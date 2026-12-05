"""Invitation records in the business's RLS context (FR-004)."""

from typing import Any, Protocol
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.identity.invitations import Invitation
from adaura.domain.identity.roles import MemberRole

_COLUMNS = "id, email, role::text, state::text, clerk_invitation_id, invited_by, created_at"


def _row(row: tuple[Any, ...]) -> Invitation:
    return Invitation(row[0], row[1], MemberRole(row[2]), row[3], row[4], row[5], row[6])


class InvitationStore(Protocol):
    async def list(self, member: Member) -> list[Invitation]: ...

    async def get(self, member: Member, invitation_id: UUID) -> Invitation | None: ...

    async def reserve(self, member: Member, email: str, role: MemberRole) -> Invitation: ...

    async def attach(self, member: Member, invitation_id: UUID, clerk_id: str) -> Invitation: ...

    async def set_state(self, member: Member, invitation_id: UUID, state: str) -> None: ...

    async def discard(self, member: Member, invitation_id: UUID) -> None: ...


class PostgresInvitationStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def list(self, member: Member) -> list[Invitation]:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                f"select {_COLUMNS} from adaura.invitations"  # noqa: S608 -- constant columns
                " where business_id = %s order by created_at desc limit 200",
                (member.business_id,),
            )
            return [_row(r) for r in await cursor.fetchall()]

    async def get(self, member: Member, invitation_id: UUID) -> Invitation | None:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                f"select {_COLUMNS} from adaura.invitations"  # noqa: S608 -- constant columns
                " where business_id = %s and id = %s",
                (member.business_id, invitation_id),
            )
            row = await cursor.fetchone()
        return _row(row) if row else None

    async def reserve(self, member: Member, email: str, role: MemberRole) -> Invitation:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "insert into adaura.invitations (business_id, email, role, invited_by)"  # noqa: S608 -- constant column list, values bound
                " values (%s, %s, %s::adaura.member_role, %s)"
                f" returning {_COLUMNS}",
                (member.business_id, email, role.value, member.user_id),
            )
            row = await cursor.fetchone()
        assert row is not None
        return _row(row)

    async def attach(self, member: Member, invitation_id: UUID, clerk_id: str) -> Invitation:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "update adaura.invitations set clerk_invitation_id = %s, updated_at = now()"  # noqa: S608 -- constant column list, values bound
                f" where business_id = %s and id = %s returning {_COLUMNS}",
                (clerk_id, member.business_id, invitation_id),
            )
            row = await cursor.fetchone()
        assert row is not None
        return _row(row)

    async def set_state(self, member: Member, invitation_id: UUID, state: str) -> None:
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "update adaura.invitations set state = %s::adaura.invitation_state,"
                " updated_at = now() where business_id = %s and id = %s and state = 'pending'",
                (state, member.business_id, invitation_id),
            )

    async def discard(self, member: Member, invitation_id: UUID) -> None:
        """Drop a reservation whose Clerk invitation was never created."""
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "update adaura.invitations set state = 'revoked', updated_at = now()"
                " where business_id = %s and id = %s and clerk_invitation_id is null",
                (member.business_id, invitation_id),
            )
