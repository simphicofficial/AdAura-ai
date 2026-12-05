"""In-app notices (FR-126). Workers write them; each member reads and marks only their own."""

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.campaigns.notifications import outcome_notice


@dataclass(frozen=True)
class Notification:
    id: UUID
    kind: str
    title: str
    body: str | None
    link: str | None
    job_id: UUID | None
    created_at: datetime
    read_at: datetime | None


async def notify_job_outcome(conn: AsyncConnection, job_id: UUID) -> None:
    """Tell the person who started the job how it ended. Jobs without a starter (scheduled
    work) produce no notice. Runs in the worker's business transaction."""
    cursor = await conn.execute(
        "select created_by, status::text, description, user_message from adaura.jobs"
        " where id = %s",
        (job_id,),
    )
    row = await cursor.fetchone()
    if row is None or row[0] is None:
        return
    notice = outcome_notice(row[1], row[2], row[3])
    if notice is None:
        return
    await conn.execute(
        "insert into adaura.notifications"
        " (business_id, recipient_user_id, kind, title, body, job_id)"
        " select business_id, created_by, %s, %s, %s, id from adaura.jobs where id = %s",
        (notice.kind, notice.title, notice.body, job_id),
    )


class NotificationStore(Protocol):
    async def list(self, member: Member, unread_only: bool, limit: int) -> list[Notification]: ...

    async def mark_read(self, member: Member, notification_id: UUID) -> Notification | None: ...

    async def unread_count(self, member: Member) -> int: ...


_COLUMNS = "id, kind, title, body, link, job_id, created_at, read_at"


def _row(row: tuple[object, ...]) -> Notification:
    return Notification(*row)  # type: ignore[arg-type]


class PostgresNotificationStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def list(self, member: Member, unread_only: bool, limit: int) -> list[Notification]:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                f"select {_COLUMNS} from adaura.notifications"  # noqa: S608 -- constant columns
                " where (not %s or read_at is null) order by created_at desc limit %s",
                (unread_only, limit),
            )
            return [_row(r) for r in await cursor.fetchall()]

    async def mark_read(self, member: Member, notification_id: UUID) -> Notification | None:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "update adaura.notifications set read_at = coalesce(read_at, now())"  # noqa: S608 -- constant column list, values bound
                f" where id = %s returning {_COLUMNS}",
                (notification_id,),
            )
            row = await cursor.fetchone()
        return _row(row) if row else None

    async def unread_count(self, member: Member) -> int:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "select count(*) from adaura.notifications where read_at is null"
            )
            row = await cursor.fetchone()
        return int(row[0]) if row else 0
