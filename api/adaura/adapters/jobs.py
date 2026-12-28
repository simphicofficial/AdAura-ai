"""Jobs and their work intent. A job row and its outbox row commit with the state change that
caused them, so work is never lost and never sent for a change that rolled back.

An attempt holds a lease identified by a random token. Only the holder of the current token can
extend or finish the attempt, so a redelivered message cannot run a job twice while the first
attempt is alive, and a late write from a dead attempt cannot overwrite a newer one.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol
from uuid import UUID, uuid4

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.campaigns.jobs import (
    GAVE_UP_MESSAGE,
    NO_RETRY,
    JobStatus,
    QueuePool,
    RetryPolicy,
    operation_key,
)

DEFAULT_LEASE = timedelta(minutes=5)


@dataclass(frozen=True)
class Job:
    id: UUID
    kind: str
    status: JobStatus
    attempt: int
    description: str
    user_message: str | None
    created_at: datetime
    finished_at: datetime | None


@dataclass(frozen=True)
class Claim:
    """The running attempt this worker owns."""

    job_id: UUID
    token: UUID
    attempt: int
    max_attempts: int
    kind: str
    operation_key: str


async def enqueue_job(
    conn: AsyncConnection,
    *,
    business_id: UUID,
    kind: str,
    subject_id: UUID,
    pool: QueuePool,
    task_name: str,
    description: str,
    created_by: UUID | None,
    payload: dict[str, Any] | None = None,
    policy: RetryPolicy = NO_RETRY,
) -> UUID:
    """Insert the job and its outbox row in the caller's transaction. Returns the job ID."""
    job_id = uuid4()
    key = operation_key(kind, subject_id, str(job_id))
    body = {"business_id": str(business_id), "job_id": str(job_id), **(payload or {})}
    await conn.execute(
        "insert into adaura.jobs (id, business_id, kind, operation_key, pool, description,"
        " created_by, max_attempts, task_name, payload)"
        " values (%s, %s, %s, %s, %s::adaura.queue_pool, %s, %s, %s, %s, %s)",
        (
            job_id, business_id, kind, key, pool.value, description, created_by,
            policy.max_attempts, task_name, Jsonb(body),
        ),
    )
    await _send(conn, business_id, key, pool.value, task_name, body, delay=None)
    return job_id


async def _send(
    conn: AsyncConnection,
    business_id: UUID,
    key: str,
    pool: str,
    task_name: str,
    body: dict[str, Any],
    delay: timedelta | None,
) -> None:
    await conn.execute(
        "insert into adaura.outbox"
        " (business_id, operation_key, pool, task_name, payload, available_at)"
        " values (%s, %s, %s::adaura.queue_pool, %s, %s, now() + %s)",
        (business_id, key, pool, task_name, Jsonb(body), delay or timedelta(0)),
    )


async def start_job(
    conn: AsyncConnection, job_id: UUID, worker: str, lease: timedelta = DEFAULT_LEASE
) -> Claim | None:
    """Claim the job for a new attempt. None when it finished already, when another attempt
    holds a live lease, or when its attempts are used up (the reconciler fails those)."""
    cursor = await conn.execute(
        "update adaura.jobs set status = 'running', attempt = attempt + 1,"
        " started_at = coalesce(started_at, now()), lease_owner = %s, lease_token = %s,"
        " lease_expires_at = now() + %s, next_attempt_at = null, updated_at = now()"
        " where id = %s and attempt < max_attempts and ("
        "   status in ('queued', 'retrying')"
        "   or (status = 'running' and lease_expires_at < now()))"
        " returning attempt, max_attempts, kind, operation_key, lease_token",
        (worker, uuid4(), lease, job_id),
    )
    row = await cursor.fetchone()
    if row is None:
        return None
    await record_progress(conn, job_id, "job.started")
    return Claim(job_id, row[4], row[0], row[1], row[2], row[3])


async def extend_lease(
    conn: AsyncConnection, claim: Claim, lease: timedelta = DEFAULT_LEASE
) -> bool:
    """Heartbeat. False means the attempt lost its lease and must stop writing."""
    cursor = await conn.execute(
        "update adaura.jobs set lease_expires_at = now() + %s, updated_at = now()"
        " where id = %s and status = 'running' and lease_token = %s returning id",
        (lease, claim.job_id, claim.token),
    )
    return await cursor.fetchone() is not None


async def finish_job(
    conn: AsyncConnection,
    job_id: UUID,
    status: JobStatus,
    user_message: str | None,
    *,
    token: UUID | None = None,
    error_code: str | None = None,
) -> bool:
    """End the running attempt. With a token, only the lease holder can finish it."""
    cursor = await conn.execute(
        "update adaura.jobs set status = %s::adaura.job_status, user_message = %s,"
        " last_error_code = %s, finished_at = now(), lease_owner = null,"
        " lease_token = null, lease_expires_at = null, updated_at = now()"
        " where id = %s and status = 'running' and (%s::uuid is null or lease_token = %s)"
        " returning id",
        (status.value, user_message, error_code, job_id, token, token),
    )
    finished = await cursor.fetchone() is not None
    if finished:
        await record_progress(
            conn, job_id, "job.finished", outcome=status.value, message=user_message
        )
    return finished


async def schedule_retry(
    conn: AsyncConnection,
    claim: Claim,
    delay: timedelta,
    error_code: str,
    user_message: str,
) -> bool:
    """Put the attempt back to ``retrying`` and queue the same task again after ``delay``."""
    cursor = await conn.execute(
        "update adaura.jobs set status = 'retrying', next_attempt_at = now() + %s,"
        " last_error_code = %s, user_message = %s, lease_owner = null, lease_token = null,"
        " lease_expires_at = null, updated_at = now()"
        " where id = %s and status = 'running' and lease_token = %s"
        " returning business_id, pool::text, task_name, payload",
        (delay, error_code, user_message, claim.job_id, claim.token),
    )
    row = await cursor.fetchone()
    if row is None or row[2] is None:
        return False
    key = f"{claim.operation_key}:retry:{claim.attempt}"
    await _send(conn, row[0], key, row[1], row[2], dict(row[3]), delay)
    await record_progress(
        conn, claim.job_id, "job.retrying", outcome=error_code, message=user_message
    )
    return True


async def requeue_stalled(conn: AsyncConnection, job_id: UUID, generation: str) -> str:
    """Reconciler: a job whose attempt died or whose message was lost. Queue it again if it has
    attempts left, otherwise fail it. ``generation`` makes the new outbox key unique per pass.
    Returns 'requeued', 'failed' or 'skipped' (it moved on since the scan)."""
    cursor = await conn.execute(
        "select status::text, attempt, max_attempts, business_id, pool::text, task_name,"
        " payload, operation_key, lease_expires_at < now()"
        " from adaura.jobs where id = %s for update",
        (job_id,),
    )
    row = await cursor.fetchone()
    if row is None:
        return "skipped"
    status, attempt, max_attempts, business_id, pool, task_name, payload, key, expired = row
    if status == "running" and not expired:
        return "skipped"
    if status not in ("running", "queued", "retrying"):
        return "skipped"
    if attempt >= max_attempts or task_name is None:
        await conn.execute(
            "update adaura.jobs set status = 'failed', finished_at = now(),"
            " last_error_code = 'attempts_exhausted', lease_owner = null, lease_token = null,"
            " lease_expires_at = null, updated_at = now(), user_message = %s"
            " where id = %s",
            (GAVE_UP_MESSAGE, job_id),  # an earlier "we will try again" is no longer true
        )
        await dead_letter_job(conn, job_id, "attempts_exhausted", "the worker stopped")
        await record_progress(conn, job_id, "job.finished", outcome=JobStatus.FAILED.value)
        return "failed"
    await conn.execute(
        "update adaura.jobs set status = 'retrying', next_attempt_at = now(),"
        " lease_owner = null, lease_token = null, lease_expires_at = null, updated_at = now()"
        " where id = %s",
        (job_id,),
    )
    await _send(
        conn, business_id, f"{key}:reconcile:{generation}", pool, task_name, dict(payload), None
    )
    return "requeued"


async def dead_letter_job(
    conn: AsyncConnection, job_id: UUID, reason: str, detail: str | None
) -> None:
    """Keep a job that no attempt will finish, for an operator to look at."""
    await conn.execute(
        "insert into adaura.dead_letters"
        " (business_id, job_id, task_name, operation_key, attempts, reason_code, safe_detail)"
        " select business_id, id, coalesce(task_name, kind), operation_key, attempt, %s, %s"
        " from adaura.jobs where id = %s",
        (reason, (detail or "")[:500] or None, job_id),
    )


async def record_progress(
    conn: AsyncConnection,
    job_id: UUID,
    event_type: str,
    *,
    outcome: str | None = None,
    message: str | None = None,
) -> None:
    """Durable, ordered event for later SSE replay. The business comes from the job row."""
    await conn.execute(
        "insert into adaura.progress_events (business_id, job_id, event_type, outcome, message)"
        " select business_id, id, %s, %s, %s from adaura.jobs where id = %s",
        (event_type, outcome, message, job_id),
    )


class JobStore(Protocol):
    async def get(self, member: Member, job_id: UUID) -> Job | None: ...


class PostgresJobStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def get(self, member: Member, job_id: UUID) -> Job | None:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "select id, kind, status::text, attempt, description, user_message,"
                " created_at, finished_at from adaura.jobs where id = %s and business_id = %s",
                (job_id, member.business_id),
            )
            row = await cursor.fetchone()
        if row is None:
            return None
        return Job(
            id=row[0],
            kind=row[1],
            status=JobStatus(row[2]),
            attempt=row[3],
            description=row[4],
            user_message=row[5],
            created_at=row[6],
            finished_at=row[7],
        )
