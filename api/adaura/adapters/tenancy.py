"""Local business membership and the transaction-local tenant context that RLS reads."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import LiteralString, Protocol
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


@dataclass(frozen=True)
class _Context:
    """The settings the RLS policies read, for one transaction only."""

    sql: LiteralString
    params: tuple[str, ...]


def _business_context(business_id: UUID) -> _Context:
    return _Context("select set_config('adaura.business_id', %s, true)", (str(business_id),))


def _member_context(member: Member) -> _Context:
    return _Context(
        "select set_config('adaura.business_id', %s, true),"
        " set_config('adaura.user_id', %s, true)",
        (str(member.business_id), str(member.user_id)),
    )


@asynccontextmanager
async def _transaction(pool: AsyncConnectionPool,
                       context: _Context) -> AsyncIterator[AsyncConnection]:
    """A transaction that starts with its context, both sent in one network trip.

    ``pool.connection()`` ends it: commit when the block succeeds, rollback when it raises.
    The explicit ``begin`` is what lets the two travel together. ``conn.transaction()`` waits
    for the server before the first statement, so inside this block it is a savepoint.
    """
    async with pool.connection() as conn:
        async with conn.pipeline():
            await conn.execute("begin")
            await conn.execute(context.sql, context.params)
        yield conn


@asynccontextmanager
async def business_transaction(
    pool: AsyncConnectionPool, business_id: UUID
) -> AsyncIterator[AsyncConnection]:
    """A worker transaction scoped to one business. No user: workers act for the business."""
    async with _transaction(pool, _business_context(business_id)) as conn:
        yield conn


@asynccontextmanager
async def tenant_transaction(
    pool: AsyncConnectionPool, member: Member
) -> AsyncIterator[AsyncConnection]:
    """A transaction whose RLS context is ``member``'s business and user, and nothing else."""
    async with _transaction(pool, _member_context(member)) as conn:
        yield conn


@asynccontextmanager
async def tenant_read(
    pool: AsyncConnectionPool, member: Member
) -> AsyncIterator[AsyncConnection]:
    """``tenant_transaction`` for a request that only reads: two network trips when nothing in
    the block waits for an earlier answer, one more for each step that does.

    Statements are sent without waiting, so read each result after sending every statement
    that does not depend on it, or give the loaders to ``together``. The database refuses a
    write here: its count and its errors would arrive too late to act on.
    """
    context = _member_context(member)
    async with pool.connection() as conn, conn.pipeline():
        await conn.execute("begin read only")
        await conn.execute(context.sql, context.params)
        yield conn
        await conn.execute("commit")
