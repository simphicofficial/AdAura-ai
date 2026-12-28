"""A model and its backups (D58). Every worker that calls a model asks through ``ask``.

A ``Lineup`` is the model of one kind of work with its backups after it, in the order of the
setting (``ADAURA_AI_<JOB>=first,backup``). ``ask`` makes the worker's own call with the first
one, and with the next only when a model could not answer at all. The worker passes in its
call, so counting, metering and storing stay where they are and see every model asked.

What must stay true:

* A backup is asked only when a model is busy, has used up its daily amount, does not answer or
  is gone. Never after a refusal and never after an answer we could not use: a second model
  must not be a way around a safety decision, and a bad answer is corrected with the same work.
* The daily spend caps are read again before every backup call.
* A model whose daily amount is used up is not asked again before its reset while another can
  answer. A provider that counts one amount for all its models stops them all.
* With one model, nothing differs from calling it directly.

``Availability`` lives in one process and is only a memory of what providers answered: losing it
costs one more refused call.
"""

import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Protocol
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.provider_errors import GONE, QUOTA_EXHAUSTED, RATE_LIMITED, UNAVAILABLE
from adaura.adapters.ai_usage import spend_today
from adaura.adapters.tenancy import business_transaction
from adaura.domain.ai_models import PROVIDERS, next_daily_reset
from adaura.domain.billing.spend_guard import Caps, check

log = logging.getLogger(__name__)

# The failures another model may answer. When none does, the reason given is the one that comes
# first here: a job is better served by a short wait than by a long one or by none.
_ASK_ANOTHER = (RATE_LIMITED, UNAVAILABLE, QUOTA_EXHAUSTED, GONE)
# A model its provider does not know is looked for again after this long.
GONE_FOR = timedelta(hours=1)
# Above the adapters' own 60 second limit, so their error is the one normally seen.
CALL_TIMEOUT = 75.0


class Named(Protocol):
    @property
    def provider(self) -> str: ...
    @property
    def model(self) -> str: ...


class Availability:
    """Which models cannot answer for a while. One per worker process, shared by all its work:
    a model that ran out for ad texts has run out for plans too."""

    def __init__(self, clock: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self._clock = clock
        self._spent: dict[tuple[str, str], datetime] = {}
        self._gone: dict[tuple[str, str], datetime] = {}

    def _amount(self, model: Named) -> tuple[str, str]:
        """Whose daily amount this model uses: its own, or its provider's."""
        known = PROVIDERS.get(model.provider)
        return model.provider, "" if known and known.shared_daily_amount else model.model

    def failed(self, model: Named, code: str) -> None:
        if code == QUOTA_EXHAUSTED:
            until = next_daily_reset(self._clock(), model.provider)
            self._spent[self._amount(model)] = until
            log.warning("ai_daily_amount_used_up provider=%s model=%s until=%s",
                        model.provider, model.model, until.isoformat())
        elif code == GONE:
            self._gone[(model.provider, model.model)] = self._clock() + GONE_FOR
            log.error("ai_model_gone provider=%s model=%s", model.provider, model.model)

    def spent_until(self, model: Named) -> datetime | None:
        until = self._spent.get(self._amount(model))
        return until if until is not None and self._clock() < until else None

    def gone(self, model: Named) -> bool:
        until = self._gone.get((model.provider, model.model))
        return until is not None and self._clock() < until


class Lineup[M: Named]:
    def __init__(self, first: M, *backups: M, availability: Availability | None = None) -> None:
        self.models: tuple[M, ...] = (first, *backups)
        self.availability = availability or Availability()

    @property
    def first(self) -> M:
        return self.models[0]

    def attempt_limit(self, calls: int) -> float:
        """Seconds for an attempt of ``calls`` calls when every model is asked each time, plus
        half a minute for storage and image work."""
        return calls * len(self.models) * CALL_TIMEOUT + 30.0

    def there(self, only: str | None = None) -> tuple[M, ...]:
        """The models that exist: just the one named ``only`` when it is among them. Never
        empty, so work always ends with a provider's own answer."""
        found = tuple(m for m in self.models if not self.availability.gone(m))
        return tuple(m for m in found if m.model == only) or found or (self.first,)

    def keeps(self, name: str | None) -> bool:
        """Whether work that began with this model can go on with it."""
        return any(model.model == name for model in self.there())

    def spent_until(self, only: str | None = None) -> datetime | None:
        """When the first of them can answer again, if all have used up their daily amount."""
        until = [self.availability.spent_until(model) for model in self.there(only)]
        times = [at for at in until if at is not None]
        return min(times) if len(times) == len(until) else None


async def ask[M: Named, R](lineup: Lineup[M], call: Callable[[M], Awaitable[R]],
                           allowed: Callable[[], Awaitable[bool]],
                           only: str | None = None) -> R:
    """The first usable result of ``call``, from the first model that can answer.

    ``call`` makes and meters one call; what it raises carries a ``code`` when the provider
    failed. ``allowed`` says whether another call may be made now. ``only`` keeps to one model:
    it has no backup unless it is gone."""
    failures: dict[str, Exception] = {}
    models, availability = lineup.there(only), lineup.availability
    # When every model is spent the first is asked all the same, so that a provider's change of
    # mind is seen; a worker that must not ask looks at ``spent_until`` before.
    ready = [m for m in models if availability.spent_until(m) is None] or models[:1]
    for model in ready:
        if failures:
            if availability.spent_until(model) is not None:
                continue  # its provider's amount ran out a moment ago
            if not await allowed():
                break
            log.warning("ai_backup_used provider=%s model=%s after=%s", model.provider,
                        model.model, ",".join(failures))
        try:
            return await call(model)
        except Exception as error:
            code = getattr(error, "code", None)
            if code not in _ASK_ANOTHER:
                raise
            availability.failed(model, code)
            failures.setdefault(code, error)
    # The one model this work kept to is gone, so it goes on with another.
    if GONE in failures and models[0].model == only and lineup.there()[0].model != only \
            and await allowed():
        return await ask(lineup, call, allowed)
    raise next(failures[code] for code in _ASK_ANOTHER if code in failures)


def under_caps(pool: AsyncConnectionPool, business_id: UUID, caps: Caps,
               clock: Callable[[], datetime]) -> Callable[[], Awaitable[bool]]:
    """``allowed`` for ``ask``: whether the daily spend caps leave room for another call."""

    async def allowed() -> bool:
        async with business_transaction(pool, business_id) as conn:
            return check(await spend_today(conn), caps, clock()).allowed

    return allowed
