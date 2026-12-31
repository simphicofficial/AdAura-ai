"""Read the active business's team through RLS: every query runs in the member's tenant context."""

from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.identity.members import Profile, TeamMember
from adaura.domain.identity.roles import MemberRole


async def load_profile(conn: AsyncConnection, member: Member) -> Profile:
    cursor = await conn.execute(
        "select u.email, u.display_name, b.name from adaura.users u, adaura.businesses b"
        " where u.id = %s and b.id = %s",
        (member.user_id, member.business_id),
    )
    row = await cursor.fetchone()
    if row is None:
        raise LookupError("member profile not visible")
    return Profile(member.user_id, row[0], row[1], member.business_id, row[2])


class TeamStore(Protocol):
    async def profile(self, member: Member) -> Profile: ...

    async def members(self, member: Member) -> list[TeamMember]: ...

    async def membership(self, member: Member, membership_id: UUID) -> TeamMember | None: ...

    async def active_owner_count(self, member: Member) -> int: ...

    async def mark_removed(self, member: Member, target: TeamMember) -> None: ...


_TEAM = (
    "select m.id, m.business_id, u.id, u.clerk_user_id, u.email, u.display_name,"
    " m.role::text, m.state::text, m.revision"
    " from adaura.memberships m join adaura.users u on u.id = m.user_id"
    " where m.business_id = %s"
)


def _team_member(row: tuple[Any, ...]) -> TeamMember:
    return TeamMember(
        membership_id=row[0],
        business_id=row[1],
        user_id=row[2],
        clerk_user_id=row[3],
        email=row[4],
        display_name=row[5],
        role=MemberRole(row[6]),
        state=row[7],
        revision=int(row[8]),
    )


class PostgresTeamStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def profile(self, member: Member) -> Profile:
        async with tenant_read(self._pool, member) as conn:
            return await load_profile(conn, member)

    async def members(self, member: Member) -> list[TeamMember]:
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                f"{_TEAM} order by m.created_at, m.id", (member.business_id,)
            )
            return [_team_member(row) for row in await cursor.fetchall()]

    async def membership(self, member: Member, membership_id: UUID) -> TeamMember | None:
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                f"{_TEAM} and m.id = %s", (member.business_id, membership_id)
            )
            row = await cursor.fetchone()
        return _team_member(row) if row else None

    async def active_owner_count(self, member: Member) -> int:
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                "select count(*) from adaura.memberships m"
                " join adaura.users u on u.id = m.user_id"
                " where m.business_id = %s and m.role = 'owner' and m.state = 'active'"
                " and u.deleted_at is null",
                (member.business_id,),
            )
            row = await cursor.fetchone()
        return int(row[0]) if row else 0

    async def mark_removed(self, member: Member, target: TeamMember) -> None:
        """Mirror a removal Clerk has confirmed. The webhook that follows converges on it."""
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "select clerk_membership_id from adaura.memberships"
                " where business_id = %s and id = %s",
                (member.business_id, target.membership_id),
            )
            row = await cursor.fetchone()
            if row is None or row[0] is None:
                return
            await conn.execute(
                "select adaura.project_clerk_membership"
                "(%s, %s, %s, null, clock_timestamp(), true)",
                (row[0], member.clerk_org_id, target.clerk_user_id),
            )
