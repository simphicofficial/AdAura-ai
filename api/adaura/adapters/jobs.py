"""Jobs and their work intent. A job row and its outbox row commit with the state change that
caused them, so work is never lost and never sent for a change that rolled back."""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID, uuid4

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.campaigns.jobs import JobStatus, QueuePool, operation_key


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
) -> UUID:
    """Insert the job and its outbox row in the caller's transaction. Returns the job ID."""
    job_id = uuid4()
    key = operation_key(kind, subject_id, str(job_id))
    body = {"business_id": str(business_id), "job_id": str(job_id), **(payload or {})}
    await conn.execute(
        "insert into adaura.jobs"
        " (id, business_id, kind, operation_key, pool, description, created_by, max_attempts)"
        " values (%s, %s, %s, %s, %s::adaura.queue_pool, %s, %s, 1)",
        (job_id, business_id, kind, key, pool.value, description, created_by),
    )
    await conn.execute(
        "insert into adaura.outbox (business_id, operation_key, pool, task_name, payload)"
        " values (%s, %s, %s::adaura.queue_pool, %s, %s)",
        (business_id, key, pool.value, task_name, Jsonb(body)),
    )
    return job_id


async def start_job(conn: AsyncConnection, job_id: UUID, worker: str) -> bool:
    """Claim the job for this attempt. False when it already finished (a replayed message)."""
    cursor = await conn.execute(
        "update adaura.jobs set status = 'running', attempt = attempt + 1,"
        " started_at = coalesce(started_at, now()), lease_owner = %s,"
        " lease_expires_at = now() + interval '5 minutes', updated_at = now()"
        " where id = %s and status in ('queued', 'retrying', 'running') returning id",
        (worker, job_id),
    )
    started = await cursor.fetchone() is not None
    if started:
        await record_progress(conn, job_id, "job.started")
    return started


async def finish_job(
    conn: AsyncConnection, job_id: UUID, status: JobStatus, user_message: str | None
) -> None:
    await conn.execute(
        "update adaura.jobs set status = %s::adaura.job_status, user_message = %s,"
        " finished_at = now(), lease_owner = null, lease_expires_at = null, updated_at = now()"
        " where id = %s and status = 'running'",
        (status.value, user_message, job_id),
    )
    await record_progress(conn, job_id, "job.finished", outcome=status.value, message=user_message)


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
