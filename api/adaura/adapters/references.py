"""Competitor references through RLS (FR-021 to FR-023). Every change, its jobs and its outbox
rows commit together; concurrent edits of one business queue on a transaction lock."""

from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.jobs import enqueue_job
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.brand.references import (
    FailureReason,
    ReferenceSite,
    ReferenceStatus,
    check_retry,
    plan_reference_set,
)
from adaura.domain.campaigns.jobs import QueuePool

RETRIEVE_KIND = "brand.retrieve_reference"
RETRIEVE_TASK = "adaura.brand.retrieve_reference"
EXCERPT_LENGTH = 280

_SITE_COLUMNS = (
    "s.id, s.url, s.position, s.status::text, s.failure_reason, s.retrieved_at, s.last_job_id,"  # noqa: S608 -- constant column list, values bound
    f" (select left(d.body_text, {EXCERPT_LENGTH}) from adaura.reference_documents d"
    "   where d.business_id = s.business_id and d.reference_site_id = s.id"
    "   order by d.captured_at desc limit 1)"
)


def site_of(row: tuple[Any, ...]) -> ReferenceSite:
    return ReferenceSite(
        id=row[0],
        url=row[1],
        position=row[2],
        status=ReferenceStatus(row[3]),
        failure_reason=FailureReason(row[4]) if row[4] else None,
        retrieved_at=row[5],
        last_job_id=row[6],
        excerpt=row[7],
    )


class ReferenceStore(Protocol):
    async def current(self, member: Member) -> list[ReferenceSite]: ...

    async def replace(self, member: Member, urls: list[str]) -> list[ReferenceSite]: ...

    async def retry(self, member: Member, site_id: UUID) -> ReferenceSite: ...


async def _current(conn: AsyncConnection, business_id: UUID) -> list[ReferenceSite]:
    cursor = await conn.execute(
        f"select {_SITE_COLUMNS} from adaura.reference_sites s"  # noqa: S608 -- constant column list, values bound
        " where s.business_id = %s and s.removed_at is null order by s.position",
        (business_id,),
    )
    return [site_of(row) for row in await cursor.fetchall()]


async def _lock(conn: AsyncConnection, business_id: UUID) -> None:
    await conn.execute(
        "select pg_advisory_xact_lock(hashtextextended('adaura.reference_sites:' || %s, 0))",
        (str(business_id),),
    )


async def _queue(conn: AsyncConnection, member: Member, site_id: UUID, url: str) -> UUID:
    job_id = await enqueue_job(
        conn,
        business_id=member.business_id,
        kind=RETRIEVE_KIND,
        subject_id=site_id,
        pool=QueuePool.BATCH,
        task_name=RETRIEVE_TASK,
        description=f"Read competitor website {url}",
        created_by=member.user_id,
        payload={"reference_site_id": str(site_id)},
    )
    await conn.execute(
        "update adaura.reference_sites set last_job_id = %s where id = %s", (job_id, site_id)
    )
    return job_id


async def _audit(
    conn: AsyncConnection, member: Member, action: str, details: dict[str, Any]
) -> None:
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, 'reference_sites', %s, %s)",
        (
            member.business_id,
            member.user_id,
            member.role.value,
            action,
            str(member.business_id),
            Jsonb(details),
        ),
    )


class PostgresReferenceStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def current(self, member: Member) -> list[ReferenceSite]:
        async with tenant_read(self._pool, member) as conn:
            return await _current(conn, member.business_id)

    async def replace(self, member: Member, urls: list[str]) -> list[ReferenceSite]:
        """Make ``urls`` the current set. Unchanged URLs keep their status and text."""
        async with tenant_transaction(self._pool, member) as conn:
            await _lock(conn, member.business_id)
            # Planned under the lock, so two editors cannot both add a third reference.
            plan = plan_reference_set(await _current(conn, member.business_id), urls, member.role)
            if plan.remove:
                await conn.execute(
                    "update adaura.reference_sites set removed_at = now()"
                    " where business_id = %s and id = any(%s)",
                    (member.business_id, [site.id for site in plan.remove]),
                )
            for position, url in plan.add:
                cursor = await conn.execute(
                    "insert into adaura.reference_sites (business_id, url, position, created_by)"
                    " values (%s, %s, %s, %s) returning id",
                    (member.business_id, url, position, member.user_id),
                )
                row = await cursor.fetchone()
                assert row is not None
                await _queue(conn, member, row[0], url)
            if plan.add or plan.remove:
                await _audit(
                    conn,
                    member,
                    "brand.references_saved",
                    {
                        "added": [url for _, url in plan.add],
                        "removed": [site.url for site in plan.remove],
                    },
                )
            return await _current(conn, member.business_id)

    async def retry(self, member: Member, site_id: UUID) -> ReferenceSite:
        async with tenant_transaction(self._pool, member) as conn:
            await _lock(conn, member.business_id)
            current = {site.id: site for site in await _current(conn, member.business_id)}
            site = check_retry(current.get(site_id), member.role)
            await conn.execute(
                "update adaura.reference_sites set status = 'pending', failure_reason = null"
                " where id = %s",
                (site.id,),
            )
            await _queue(conn, member, site.id, site.url)
            await _audit(conn, member, "brand.reference_retried", {"url": site.url})
            refreshed = {s.id: s for s in await _current(conn, member.business_id)}
            return refreshed[site.id]


# Worker side: the batch task records outcomes through these, inside business_transaction.


async def load_for_retrieval(
    conn: AsyncConnection, site_id: UUID
) -> tuple[str, datetime | None] | None:
    """The current URL of a site that still exists, or None when it was removed."""
    cursor = await conn.execute(
        "select url, removed_at from adaura.reference_sites where id = %s", (site_id,)
    )
    row = await cursor.fetchone()
    if row is None or row[1] is not None:
        return None
    return row[0], row[1]


async def record_document(
    conn: AsyncConnection,
    *,
    business_id: UUID,
    site_id: UUID,
    source_url: str,
    title: str | None,
    body_text: str,
    content_sha256: str,
    fetcher_version: str,
) -> None:
    await conn.execute(
        "insert into adaura.reference_documents (business_id, reference_site_id, source_url,"
        " title, body_text, content_sha256, fetcher_version) values (%s, %s, %s, %s, %s, %s, %s)",
        (business_id, site_id, source_url, title, body_text, content_sha256, fetcher_version),
    )
    await conn.execute(
        "update adaura.reference_sites set status = 'ready', failure_reason = null,"
        " retrieved_at = now() where id = %s",
        (site_id,),
    )


async def record_failure(conn: AsyncConnection, site_id: UUID, reason: FailureReason) -> None:
    await conn.execute(
        "update adaura.reference_sites set status = 'failed', failure_reason = %s,"
        " retrieved_at = now() where id = %s",
        (reason.value, site_id),
    )
