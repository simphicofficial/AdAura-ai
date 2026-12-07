"""The price of a paid action, and the checks made before credits are held (D40).

A paid request is admitted in a fixed order, inside the transaction that will hold the credits:
the daily AI caps, then whether the provider is switched on, then whether the rate the member
was shown is still the rate. A refusal at any step holds nothing and queues nothing. The hold
itself is ``reserve_credits``; when the balance is short the refusal carries what was needed
and what was available.
"""

import logging
from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai_usage import spend_today
from adaura.adapters.credits import Reservation, reserve_credits
from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.billing.credits import InsufficientCredits, UnpricedOperation
from adaura.domain.billing.spend_guard import Caps, check

log = logging.getLogger(__name__)

MODEL_OPERATION = "model.generate"
FITTING_OPERATION = "fitting.generate"
# What a member can ask the price of. Sets of visuals join this list in P3.3.
QUOTABLE = frozenset({MODEL_OPERATION, FITTING_OPERATION})

PaidRefusal = Literal[
    "ai_budget_reached", "ai_paused", "generation_unavailable", "quote_changed",
    "insufficient_credits",
]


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


class PaidRefused(Exception):
    def __init__(self, code: PaidRefusal, *, quote: Quote | None = None,
                 resets_at: datetime | None = None, retry_after: int = 0) -> None:
        super().__init__(code)
        self.code: PaidRefusal = code
        self.quote = quote
        self.resets_at = resets_at
        self.retry_after = retry_after


async def read_quote(conn: AsyncConnection, business_id: UUID, operation: str) -> Quote:
    """The active rate, chosen exactly as ``reserve_credits`` chooses it, and the balance."""
    cursor = await conn.execute(
        "select version, credits from adaura.operation_rates"
        " where operation = %s and effective_from <= now()"
        " and (retired_at is null or retired_at > now())"
        " order by version desc limit 1",
        (operation,),
    )
    rate = await cursor.fetchone()
    if rate is None:
        raise UnpricedOperation
    cursor = await conn.execute(
        "select monthly_available + top_up_available from adaura.credit_balances"
        " where business_id = %s",
        (business_id,),
    )
    balance = await cursor.fetchone()
    return Quote(operation, int(rate[1]), int(rate[0]), max(int(balance[0]), 0) if balance else 0)


async def admit(conn: AsyncConnection, business_id: UUID, operation: str, gate: PaidGate,
                now: datetime) -> Quote:
    """Caps, then provider, then the quoted rate. Returns the quote the hold will be made at."""
    verdict = check(await spend_today(conn), gate.caps, now)
    if not verdict.allowed:
        assert verdict.code is not None
        if verdict.code == "ai_paused":
            # There is no operator inbox yet; alerting on this event name is P7.
            log.error("ai_global_cap_reached business=%s operation=%s", business_id, operation)
        raise PaidRefused(verdict.code, resets_at=verdict.resets_at,
                          retry_after=verdict.retry_after(now))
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


class QuoteStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def quote(self, member: Member, operation: str) -> Quote:
        async with tenant_transaction(self._pool, member) as conn:
            return await read_quote(conn, member.business_id, operation)
