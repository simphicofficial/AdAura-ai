"""The price of a paid action, and the checks made before credits are held (D40).

A paid request is admitted in a fixed order, inside the transaction that will hold the credits:
the daily AI caps, then whether the provider is switched on, then whether the rate the member
was shown is still the rate. A refusal at any step holds nothing and queues nothing. The hold
itself is ``reserve_credits``; when the balance is short the refusal carries what was needed
and what was available.
"""

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai_usage import spend_today
from adaura.adapters.credits import Reservation, reserve_credits
from adaura.adapters.postgres import together
from adaura.adapters.tenancy import Member, tenant_read
from adaura.domain.billing.credits import InsufficientCredits, UnpricedOperation
from adaura.domain.billing.spend_guard import Caps, check
from adaura.domain.creative.generation import (
    COPY_OPERATION,
    MAX_VISUALS,
    MIN_VISUALS,
    VISUAL_OPERATION,
    copy_credit_key,
    visual_key,
)
from adaura.domain.creative.studio import PAID_OPERATIONS

log = logging.getLogger(__name__)

MODEL_OPERATION = "model.generate"
FITTING_OPERATION = "fitting.generate"
# What a member can ask the price of as one operation. A set of visuals has its own quote.
QUOTABLE = frozenset({MODEL_OPERATION, FITTING_OPERATION}) | PAID_OPERATIONS

PaidRefusal = Literal[
    "ai_budget_reached", "ai_paused", "generation_unavailable", "quote_changed",
    "insufficient_credits",
]


# Which version of an operation's rate is in force: the same rule as ``reserve_credits``, so
# a price shown to a member is the price a hold takes.
_IN_FORCE = "effective_from <= now() and (retired_at is null or retired_at > now())"


@dataclass(frozen=True)
class Rate:
    operation: str
    credits: int
    rate_version: int


@dataclass(frozen=True)
class Quote:
    operation: str
    credits: int
    rate_version: int
    available: int

    @property
    def affordable(self) -> bool:
        return self.available >= self.credits


@dataclass(frozen=True)
class PaidGate:
    """What the request brings to the checks: the caps from settings, whether the AI provider
    is switched on, and the rate version the member was quoted (None skips that check)."""

    caps: Caps
    provider_on: bool
    rate_version: int | None = None


@dataclass(frozen=True)
class QuoteLine:
    operation: str
    units: int
    unit_credits: int
    rate_version: int

    @property
    def credits(self) -> int:
        return self.units * self.unit_credits


@dataclass(frozen=True)
class SetQuote:
    """The price of a generation set, or of retrying what a set is missing: one line per
    operation. ``max_affordable_target`` is the largest number of visuals the balance covers
    (0 when it covers none), so the member can be offered a smaller request."""

    target_visuals: int
    lines: tuple[QuoteLine, ...]
    available: int
    max_affordable_target: int

    @property
    def credits(self) -> int:
        return sum(line.credits for line in self.lines)

    @property
    def affordable(self) -> bool:
        return self.available >= self.credits

    @property
    def token(self) -> str:
        """Names every rate in the quote. A request that carries it is refused when any of
        them changed."""
        return "+".join(f"{line.operation}@{line.rate_version}" for line in self.lines)


@dataclass(frozen=True)
class SetGate:
    """As ``PaidGate``, for a set: the models of its pictures and of its texts must both be on."""

    caps: Caps
    provider_on: bool
    quote_token: str | None = None


class PaidRefused(Exception):
    def __init__(self, code: PaidRefusal, *, quote: Quote | None = None,
                 set_quote: SetQuote | None = None,
                 resets_at: datetime | None = None, retry_after: int = 0) -> None:
        super().__init__(code)
        self.code: PaidRefusal = code
        self.quote = quote
        self.set_quote = set_quote
        self.resets_at = resets_at
        self.retry_after = retry_after


async def _rate(conn: AsyncConnection, operation: str) -> tuple[Any, ...] | None:
    cursor = await conn.execute(
        "select version, credits from adaura.operation_rates"  # noqa: S608 -- constant rule
        f" where operation = %s and {_IN_FORCE} order by version desc limit 1",
        (operation,),
    )
    return await cursor.fetchone()


async def _available(conn: AsyncConnection, business_id: UUID) -> int:
    cursor = await conn.execute(
        "select monthly_available + top_up_available from adaura.credit_balances"
        " where business_id = %s",
        (business_id,),
    )
    balance = await cursor.fetchone()
    return max(int(balance[0]), 0) if balance else 0


async def read_quote(conn: AsyncConnection, business_id: UUID, operation: str) -> Quote:
    """The active rate, chosen exactly as ``reserve_credits`` chooses it, and the balance."""
    rate, available = await together(conn, _rate(conn, operation), _available(conn, business_id))
    if rate is None:
        raise UnpricedOperation
    return Quote(operation, int(rate[1]), int(rate[0]), available)


async def read_rates(conn: AsyncConnection) -> list[Rate]:
    """Every operation's rate in force, in operation order."""
    cursor = await conn.execute(
        "select distinct on (operation) operation, credits, version"  # noqa: S608 -- constant
        f" from adaura.operation_rates where {_IN_FORCE} order by operation, version desc"
    )
    return [Rate(str(op), int(credits), int(version))
            for op, credits, version in await cursor.fetchall()]


async def _check_caps(conn: AsyncConnection, business_id: UUID, operation: str, caps: Caps,
                      now: datetime) -> None:
    verdict = check(await spend_today(conn), caps, now)
    if not verdict.allowed:
        assert verdict.code is not None
        if verdict.code == "ai_paused":
            # There is no operator inbox yet; alerting on this event name is P7.
            log.error("ai_global_cap_reached business=%s operation=%s", business_id, operation)
        raise PaidRefused(verdict.code, resets_at=verdict.resets_at,
                          retry_after=verdict.retry_after(now))


async def admit(conn: AsyncConnection, business_id: UUID, operation: str, gate: PaidGate,
                now: datetime) -> Quote:
    """Caps, then provider, then the quoted rate. Returns the quote the hold will be made at."""
    await _check_caps(conn, business_id, operation, gate.caps, now)
    if not gate.provider_on:
        raise PaidRefused("generation_unavailable")
    quote = await read_quote(conn, business_id, operation)
    if gate.rate_version is not None and gate.rate_version != quote.rate_version:
        raise PaidRefused("quote_changed", quote=quote)
    return quote


async def hold(conn: AsyncConnection, key: str, quote: Quote, job_id: UUID,
               actor: UUID) -> Reservation | None:
    """Hold the quoted operation's credits for ``job_id``. The job row must already exist. A
    short balance aborts the transaction, so the caller's job and row are rolled back too."""
    try:
        return await reserve_credits(conn, key, quote.operation, job_id, actor)
    except InsufficientCredits as error:
        raise PaidRefused("insufficient_credits", quote=quote) from error


async def quote_set(conn: AsyncConnection, business_id: UUID, visuals: int, *,
                    copy: bool = True, new: bool = True) -> SetQuote:
    """Price ``visuals`` visual slots and, with ``copy``, the copy set. For a new set the
    affordable target is looked for among the allowed set sizes; for a retry, among 1 to the
    number of missing visuals."""
    wanted = [(VISUAL_OPERATION, visuals)] if visuals > 0 or new else []
    if copy:
        wanted.append((COPY_OPERATION, 1))
    quotes = await together(conn, *(read_quote(conn, business_id, operation)
                                    for operation, _ in wanted))
    lines = tuple(QuoteLine(quote.operation, units, quote.credits, quote.rate_version)
                  for quote, (_, units) in zip(quotes, wanted, strict=True))
    credits = {quote.operation: quote.credits for quote in quotes}
    visual_rate, copy_cost = credits.get(VISUAL_OPERATION, 0), credits.get(COPY_OPERATION, 0)
    available = quotes[0].available if quotes else 0
    sizes = range(MAX_VISUALS, MIN_VISUALS - 1, -1) if new else range(visuals, 0, -1)
    affordable = next((size for size in sizes
                       if size * visual_rate + copy_cost <= available), 0)
    return SetQuote(visuals, lines, available, affordable)


async def admit_set(conn: AsyncConnection, business_id: UUID, visuals: int, gate: SetGate,
                    now: datetime, *, copy: bool = True, new: bool = True) -> SetQuote:
    """The same order as ``admit``: caps, providers, the quoted rates, then the balance. The
    balance is checked here so a request that cannot be paid writes nothing at all."""
    await _check_caps(conn, business_id, VISUAL_OPERATION, gate.caps, now)
    if not gate.provider_on:
        raise PaidRefused("generation_unavailable")
    quote = await quote_set(conn, business_id, visuals, copy=copy, new=new)
    if gate.quote_token is not None and gate.quote_token != quote.token:
        raise PaidRefused("quote_changed", set_quote=quote)
    if not quote.affordable:
        raise PaidRefused("insufficient_credits", set_quote=quote)
    return quote


async def hold_set(conn: AsyncConnection, job_id: UUID, slots: Sequence[int], quote: SetQuote,
                   actor: UUID, *, copy: bool = True) -> None:
    """One hold per visual slot and one for the copy set, all for ``job_id``. Each is settled
    on its own: in full when its slot delivers, at zero when it does not. A balance that ran
    short since ``admit_set`` aborts the transaction, so nothing of the request remains."""
    try:
        for slot in slots:
            await reserve_credits(conn, visual_key(job_id, slot), VISUAL_OPERATION, job_id,
                                  actor)
        if copy:
            # Priced at zero today, which holds nothing; the call keeps the rule in one place.
            await reserve_credits(conn, copy_credit_key(job_id), COPY_OPERATION, job_id, actor)
    except InsufficientCredits as error:
        raise PaidRefused("insufficient_credits", set_quote=quote) from error


class QuoteStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def quote(self, member: Member, operation: str) -> Quote:
        async with tenant_read(self._pool, member) as conn:
            return await read_quote(conn, member.business_id, operation)

    async def rates(self, member: Member) -> list[Rate]:
        async with tenant_read(self._pool, member) as conn:
            return await read_rates(conn)
