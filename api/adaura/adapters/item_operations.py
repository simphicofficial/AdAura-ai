"""Rows of ``adaura.item_operations``: one per studio action on one item (D43).

An operation is the durable record of "this item is being worked on". The API inserts it in
the transaction that queues the job; the worker ends it, once, with a version or a reason.
This module only reads and writes those rows, so both the generation store (which must refuse
a new set while an item is being worked on) and the studio store can use it.

What must stay true:

* At most one running operation per item. The database enforces it with a partial unique
  index; ``item_running`` is the polite check before that.
* Only the worker changes a row, only while it is ``running``, and a model call is counted
  before it is made (``count_call``), so a crash mid-call errs toward fewer calls.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.credits import find_hold, settle_credits
from adaura.adapters.tenancy import business_transaction
from adaura.domain.creative.studio import ATTEMPTS, Action, operation_key

_COLUMNS = ("o.id, o.business_id, o.campaign_id, o.set_id, o.item_id, o.job_id, o.action,"
            " o.base_version_id, o.params, o.status, o.attempts, o.failure_code,"
            " o.result_version_id, o.requested_by, o.created_at, o.finished_at")
_OPERATION = f"select {_COLUMNS} from adaura.item_operations o"  # noqa: S608 -- constants only
_BY_JOB = _OPERATION + " where o.business_id = %s and o.job_id = %s"
_BY_ID = _OPERATION + " where o.business_id = %s and o.id = %s"
# The newest operation of each item, read for a whole set in one query.
_LATEST = (f"select distinct on (o.item_id) {_COLUMNS}"  # noqa: S608 -- constants only
           " from adaura.item_operations o where o.business_id = %s and o.item_id = any(%s)"
           " order by o.item_id, o.created_at desc, o.id desc")


@dataclass(frozen=True)
class Operation:
    id: UUID
    business_id: UUID
    campaign_id: UUID
    set_id: UUID
    item_id: UUID
    job_id: UUID
    action: Action
    base_version_id: UUID
    # What the action was asked to do, as ``studio.plan_action`` wrote it.
    params: dict[str, Any]
    status: str
    # Counted model calls; a free action makes none.
    attempts: int
    failure_code: str | None
    result_version_id: UUID | None
    requested_by: UUID
    created_at: datetime
    finished_at: datetime | None

    @property
    def running(self) -> bool:
        return self.status == "running"


def operation_of(row: Sequence[Any]) -> Operation:
    return Operation(
        id=row[0], business_id=row[1], campaign_id=row[2], set_id=row[3], item_id=row[4],
        job_id=row[5], action=Action(row[6]), base_version_id=row[7],
        params=dict(row[8] or {}), status=row[9], attempts=int(row[10]), failure_code=row[11],
        result_version_id=row[12], requested_by=row[13], created_at=row[14],
        finished_at=row[15])


# Reads ----------------------------------------------------------------------------------------


async def operation_for_job(conn: AsyncConnection, business_id: UUID,
                            job_id: UUID) -> Operation | None:
    cursor = await conn.execute(_BY_JOB, (business_id, job_id))
    row = await cursor.fetchone()
    return operation_of(row) if row else None


async def load_operation(conn: AsyncConnection, business_id: UUID,
                         operation_id: UUID) -> Operation | None:
    cursor = await conn.execute(_BY_ID, (business_id, operation_id))
    row = await cursor.fetchone()
    return operation_of(row) if row else None


async def latest_operations(conn: AsyncConnection, business_id: UUID,
                            item_ids: Sequence[UUID]) -> dict[UUID, Operation]:
    """The newest operation of each item that has one, by item."""
    if not item_ids:
        return {}
    cursor = await conn.execute(_LATEST, (business_id, list(item_ids)))
    return {row[4]: operation_of(row) for row in await cursor.fetchall()}


async def item_running(conn: AsyncConnection, business_id: UUID, item_id: UUID) -> bool:
    cursor = await conn.execute(
        "select 1 from adaura.item_operations where business_id = %s and item_id = %s"
        " and status = 'running'", (business_id, item_id))
    return await cursor.fetchone() is not None


async def running_operations(conn: AsyncConnection, business_id: UUID,
                             campaign_id: UUID) -> bool:
    """Whether any item of the campaign is being worked on. A new set and "retry missing"
    wait for it, so a paid result is never thrown away because the set changed under it."""
    cursor = await conn.execute(
        "select 1 from adaura.item_operations where business_id = %s and campaign_id = %s"
        " and status = 'running' limit 1", (business_id, campaign_id))
    return await cursor.fetchone() is not None


# Writes ---------------------------------------------------------------------------------------


async def insert_operation(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                           set_id: UUID, item_id: UUID, job_id: UUID, action: Action,
                           base_version_id: UUID, params: dict[str, Any],
                           review_id: UUID | None = None) -> UUID:
    """Record that an item is being worked on. Runs as the member: the database checks the
    role, the item and the set again, and fills in who asked. ``review_id`` is the review
    whose recommendation the action carries out; the database accepts it only for a finished
    review of the base version, and reopens the recommendation if the action fails."""
    cursor = await conn.execute(
        "insert into adaura.item_operations (business_id, campaign_id, set_id, item_id,"
        " job_id, action, base_version_id, params, review_id)"
        " values (%s, %s, %s, %s, %s, %s, %s, %s, %s) returning id",
        (business_id, campaign_id, set_id, item_id, job_id, action.value, base_version_id,
         Jsonb(params), review_id))
    row = await cursor.fetchone()
    assert row is not None
    return UUID(str(row[0]))


async def count_call(conn: AsyncConnection, operation_id: UUID) -> int | None:
    """Count one model call against a running operation, before the call is made. None when
    no call is left."""
    cursor = await conn.execute(
        "update adaura.item_operations set attempts = attempts + 1"
        " where id = %s and status = 'running' and attempts < %s returning attempts",
        (operation_id, ATTEMPTS))
    row = await cursor.fetchone()
    return int(row[0]) if row else None


async def uncount_call(conn: AsyncConnection, operation_id: UUID) -> None:
    """Give a counted call back: an outage or a rate limit is not the action's fault."""
    await conn.execute(
        "update adaura.item_operations set attempts = attempts - 1"
        " where id = %s and status = 'running' and attempts > 0", (operation_id,))


async def finish_operation(conn: AsyncConnection, operation_id: UUID,
                           version_id: UUID) -> bool:
    cursor = await conn.execute(
        "update adaura.item_operations set status = 'done', result_version_id = %s"
        " where id = %s and status = 'running' returning id", (version_id, operation_id))
    return await cursor.fetchone() is not None


async def fail_operation(conn: AsyncConnection, operation_id: UUID, code: str) -> bool:
    """End a running operation without a result. The item keeps showing what it showed."""
    cursor = await conn.execute(
        "update adaura.item_operations set status = 'failed', failure_code = %s"
        " where id = %s and status = 'running' returning id", (code, operation_id))
    return await cursor.fetchone() is not None


async def close_orphaned_operation(pool: AsyncConnectionPool, business_id: UUID,
                                   operation_id: UUID) -> bool:
    """An operation still running although its job failed for good: end it and give its hold
    back, so the item can be worked on again and nothing stays reserved."""
    async with business_transaction(pool, business_id) as conn:
        cursor = await conn.execute(
            "select j.status::text, o.job_id from adaura.item_operations o"
            " join adaura.jobs j on j.business_id = o.business_id and j.id = o.job_id"
            " where o.business_id = %s and o.id = %s and o.status = 'running'",
            (business_id, operation_id))
        row = await cursor.fetchone()
        if row is None or row[0] != "failed":
            return False  # a job that is queued, running or retrying is never touched
        hold = await find_hold(conn, operation_key(row[1]))
        if hold is not None and hold.status == "held":
            await settle_credits(conn, hold.id, 0)
        return await fail_operation(conn, operation_id, "attempts_exhausted")


__all__ = [
    "Operation", "close_orphaned_operation", "count_call", "fail_operation",
    "finish_operation", "insert_operation", "item_running", "latest_operations",
    "load_operation", "operation_for_job", "operation_of", "running_operations",
    "uncount_call",
]
