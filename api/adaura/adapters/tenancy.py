"""Local business membership and the transaction-local tenant context that RLS reads."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.clerk_directory import ClerkMembership
from adaura.domain.identity.roles import MemberRole, map_clerk_role


@dataclass(frozen=True)
class Member:
    user_id: UUID
    business_id: UUID
    membership_id: UUID
    role: MemberRole
    clerk_user_id: str
    clerk_org_id: str


class MemberStore(Protocol):
    async def resolve(self, clerk_user_id: str, clerk_org_id: str) -> Member | None: ...

    async def project(self, membership: ClerkMembership) -> None: ...


async def resolve_member(
    conn: AsyncConnection, clerk_user_id: str, clerk_org_id: str
) -> Member | None:
    """Active membership of a live user in a live business, or None."""
    cursor = await conn.execute(
        "select user_id, business_id, membership_id, role::text"
        " from adaura.resolve_member(%s, %s)",
        (clerk_user_id, clerk_org_id),
    )
    row = await cursor.fetchone()
    if row is None:
        return None
    user_id, business_id, membership_id, role = row
    return Member(
        user_id=user_id,
        business_id=business_id,
        membership_id=membership_id,
        role=MemberRole(role),
        clerk_user_id=clerk_user_id,
        clerk_org_id=clerk_org_id,
    )


async def project_membership(conn: AsyncConnection, membership: ClerkMembership) -> None:
    """Mirror a Clerk membership through the idempotent projection functions.

    The role must already map to an AdAura role; callers check before projecting.
    """
    role = map_clerk_role(membership.role_key)
    await conn.execute(
        "select adaura.project_clerk_user(%s, %s, %s, %s, false)",
        (
            membership.clerk_user_id,
            membership.email,
            membership.display_name,
            membership.user_updated_at,
        ),
    )
    await conn.execute(
        "select adaura.project_clerk_organization(%s, %s, %s, false)",
        (membership.clerk_org_id, membership.org_name, membership.org_updated_at),
    )
    await conn.execute(
        "select adaura.project_clerk_membership(%s, %s, %s, %s::adaura.member_role, %s, false)",
        (
            membership.clerk_membership_id,
            membership.clerk_org_id,
            membership.clerk_user_id,
            role.value,
            membership.updated_at,
        ),
    )


class PostgresMemberStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def resolve(self, clerk_user_id: str, clerk_org_id: str) -> Member | None:
        async with self._pool.connection() as conn:
            return await resolve_member(conn, clerk_user_id, clerk_org_id)

    async def project(self, membership: ClerkMembership) -> None:
        async with self._pool.connection() as conn, conn.transaction():
            await project_membership(conn, membership)


@asynccontextmanager
async def business_transaction(
    pool: AsyncConnectionPool, business_id: UUID
) -> AsyncIterator[AsyncConnection]:
    """A worker transaction scoped to one business. No user: workers act for the business."""
    async with pool.connection() as conn, conn.transaction():
        await conn.execute(
            "select set_config('adaura.business_id', %s, true)", (str(business_id),)
        )
        yield conn


@asynccontextmanager
async def tenant_transaction(
    pool: AsyncConnectionPool, member: Member
) -> AsyncIterator[AsyncConnection]:
    """A transaction whose RLS context is ``member``'s business and user, and nothing else."""
    async with pool.connection() as conn, conn.transaction():
        await conn.execute(
            "select set_config('adaura.business_id', %s, true),"
            " set_config('adaura.user_id', %s, true)",
            (str(member.business_id), str(member.user_id)),
        )
        yield conn
