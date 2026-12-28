"""AI usage metering and the daily spend totals (D37, D40).

Every model call writes one append-only row with its estimated cost, including calls that
failed or were refused. Only workers can insert rows. The caps are checked against
``ai_spend_today()``, a definer function that returns totals only: this business's calls and
estimated cost since midnight UTC, and the platform's estimated cost.
"""

import logging
import time
from dataclasses import dataclass
from typing import Literal, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, business_transaction, tenant_transaction
from adaura.domain.billing.ai_prices import PRICE_TABLE_VERSION, estimate_usd_micros
from adaura.domain.billing.spend_guard import Spend

log = logging.getLogger(__name__)

Capability = Literal["plan", "image", "copy", "review", "edit"]
Outcome = Literal["ok", "refused", "rate_limited", "error", "invalid_output"]

# How a failure code reads as an outcome. Anything unlisted is a plain error.
_OUTCOMES: dict[str, Outcome] = {
    "model_refused": "refused",
    "model_rate_limited": "rate_limited",
    "model_quota_exhausted": "rate_limited",
    "model_output_invalid": "invalid_output",
    "plan_invalid": "invalid_output",
}


def outcome_of(code: str | None) -> Outcome:
    if code is None:
        return "ok"
    return _OUTCOMES.get(code, "error")


@dataclass(frozen=True)
class UsageRecord:
    job_id: UUID | None
    operation_key: str
    capability: Capability
    provider: str
    model: str
    outcome: Outcome
    latency_ms: int
    input_tokens: int = 0
    output_tokens: int = 0
    image_count: int = 0
    # The job's attempt. None reads it from the job row.
    attempt: int | None = None

    @property
    def estimated_usd_micros(self) -> int:
        return estimate_usd_micros(self.model, input_tokens=self.input_tokens,
                                   output_tokens=self.output_tokens,
                                   image_count=self.image_count)


class Stopwatch:
    """Milliseconds since it was started, for the latency of one call."""

    def __init__(self) -> None:
        self._started = time.monotonic()

    def elapsed_ms(self) -> int:
        return min(int((time.monotonic() - self._started) * 1000), 3_600_000)


async def record_usage(conn: AsyncConnection, business_id: UUID, record: UsageRecord) -> None:
    await conn.execute(
        "insert into adaura.ai_usage (business_id, job_id, operation_key, attempt, capability,"
        " provider, model, input_tokens, output_tokens, image_count, latency_ms, outcome,"
        " estimated_usd_micros, price_table_version)"
        " values (%s, %s, %s, coalesce(%s, (select greatest(j.attempt, 1) from adaura.jobs j"
        " where j.business_id = %s and j.id = %s), 1), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (business_id, record.job_id, record.operation_key, record.attempt, business_id,
         record.job_id, record.capability, record.provider, record.model, record.input_tokens,
         record.output_tokens, record.image_count, record.latency_ms, record.outcome,
         record.estimated_usd_micros, PRICE_TABLE_VERSION),
    )


async def model_that_answered(conn: AsyncConnection, job_id: UUID) -> str | None:
    """The model whose answer a job used: the last call of it that went well. For an attempt
    that goes on from a result an earlier one stored; a backup may have made it (D58)."""
    cursor = await conn.execute(
        "select model from adaura.ai_usage where job_id = %s and outcome = 'ok'"
        " order by created_at desc limit 1", (job_id,))
    row = await cursor.fetchone()
    return str(row[0]) if row else None


async def spend_today(conn: AsyncConnection) -> Spend:
    """This business's totals and the platform's, inside a tenant or business transaction."""
    cursor = await conn.execute(
        "select business_calls, business_usd_micros, platform_usd_micros"
        " from adaura.ai_spend_today()"
    )
    row = await cursor.fetchone()
    assert row is not None
    return Spend(int(row[0]), int(row[1]), int(row[2]))


class UsageMeter(Protocol):
    async def record(self, business_id: UUID, record: UsageRecord) -> None: ...


class PostgresUsageMeter:
    """Writes one usage row in its own short transaction, right after the call it describes.
    The call has already been made and paid for, so a failure to record it is logged with a
    fixed event name and never fails the job."""

    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def record(self, business_id: UUID, record: UsageRecord) -> None:
        try:
            async with business_transaction(self._pool, business_id) as conn:
                await record_usage(conn, business_id, record)
        except Exception as error:  # noqa: BLE001 -- metering must not undo paid work
            log.error("ai_usage_not_recorded business=%s job=%s capability=%s model=%s: %s",
                      business_id, record.job_id, record.capability, record.model,
                      type(error).__name__)


class SpendReader(Protocol):
    async def today(self, member: Member) -> Spend: ...


class PostgresSpendReader:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def today(self, member: Member) -> Spend:
        async with tenant_transaction(self._pool, member) as conn:
            return await spend_today(conn)
