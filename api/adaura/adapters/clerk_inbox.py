"""Persist verified Clerk webhooks: the inbox row and its identity projection, in one transaction.

The API role may only insert inbox rows, so ``processed_at`` is left for the worker. The
projection itself runs inline and is idempotent: a redelivered event re-applies the same
provider-time-ordered upserts and changes nothing.
"""

from datetime import datetime
from typing import Any, Protocol

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.domain.identity.clerk_events import (
    MembershipProjection,
    OrganizationProjection,
    ProjectionCall,
    UserProjection,
)


class ProjectionIncomplete(Exception):
    """An active membership could not be mirrored yet; Clerk should redeliver."""


class ClerkInbox(Protocol):
    async def receive(
        self,
        event_id: str,
        event_type: str,
        occurred_at: datetime,
        payload: dict[str, Any],
        calls: list[ProjectionCall],
    ) -> None: ...


async def apply_projections(conn: AsyncConnection, calls: list[ProjectionCall]) -> None:
    for call in calls:
        match call:
            case UserProjection():
                await conn.execute(
                    "select adaura.project_clerk_user(%s, %s, %s, %s, %s)",
                    (
                        call.clerk_user_id,
                        call.email,
                        call.display_name,
                        call.updated_at,
                        call.deleted,
                    ),
                )
            case OrganizationProjection():
                await conn.execute(
                    "select adaura.project_clerk_organization(%s, %s, %s, %s)",
                    (call.clerk_org_id, call.name, call.updated_at, call.deleted),
                )
            case MembershipProjection():
                cursor = await conn.execute(
                    "select adaura.project_clerk_membership"
                    "(%s, %s, %s, %s::adaura.member_role, %s, %s)",
                    (
                        call.clerk_membership_id,
                        call.clerk_org_id,
                        call.clerk_user_id,
                        call.role.value if call.role else None,
                        call.updated_at,
                        call.deleted,
                    ),
                )
                row = await cursor.fetchone()
                # A removal with no local rows has nothing to revoke.
                if (row is None or row[0] is None) and not call.deleted:
                    raise ProjectionIncomplete(call.clerk_membership_id)


class PostgresClerkInbox:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def receive(
        self,
        event_id: str,
        event_type: str,
        occurred_at: datetime,
        payload: dict[str, Any],
        calls: list[ProjectionCall],
    ) -> None:
        async with self._pool.connection() as conn, conn.transaction():
            await conn.execute(
                "insert into adaura.inbox_events"
                " (provider, provider_event_id, event_type, occurred_at, payload)"
                " values ('clerk', %s, %s, %s, %s)"
                # No conflict target: naming (provider, provider_event_id) needs SELECT on
                # them, which the API role lacks. The only other unique key is a random id.
                " on conflict do nothing",
                (event_id, event_type, occurred_at, Jsonb(payload)),
            )
            await apply_projections(conn, calls)
