"""Team membership views and the rules for an Owner changing a member's role (FR-005)."""

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from adaura.domain.identity.roles import Capability, MemberRole, can


@dataclass(frozen=True)
class Profile:
    user_id: UUID
    email: str | None
    display_name: str | None
    business_id: UUID
    business_name: str


@dataclass(frozen=True)
class TeamMember:
    membership_id: UUID
    business_id: UUID
    user_id: UUID
    clerk_user_id: str
    email: str | None
    display_name: str | None
    role: MemberRole
    state: str
    revision: int


RefusalCode = Literal["forbidden", "not_found", "stale_revision", "last_owner"]


class RoleChangeRefused(Exception):
    def __init__(self, code: RefusalCode) -> None:
        super().__init__(code)
        self.code: RefusalCode = code


def check_role_change(
    actor_role: MemberRole,
    target: TeamMember | None,
    new_role: MemberRole,
    expected_revision: int,
    active_owners: int,
) -> bool:
    """Raise if the change is refused; return False when it would change nothing.

    Checks run before any Clerk call. A target outside the actor's business arrives as None,
    so it is indistinguishable from an unknown ID.
    """
    if not can(actor_role, Capability.MANAGE_TEAM_ACCOUNTS_BILLING):
        raise RoleChangeRefused("forbidden")
    if target is None or target.state != "active":
        raise RoleChangeRefused("not_found")
    if target.revision != expected_revision:
        raise RoleChangeRefused("stale_revision")
    if target.role is new_role:
        return False
    if target.role is MemberRole.OWNER and active_owners <= 1:
        raise RoleChangeRefused("last_owner")
    return True
