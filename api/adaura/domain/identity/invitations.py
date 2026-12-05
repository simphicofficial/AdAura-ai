"""Owner-managed invitations and member removal (FR-004, FR-005).

Clerk sends the invitation and owns acceptance; AdAura keeps a tenant-scoped record so the
team page can show who is pending. A pending invitation whose email has since joined is
shown as accepted, and one older than ``INVITATION_TTL`` as expired, without a webhook.
"""

import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from adaura.domain.identity.members import TeamMember
from adaura.domain.identity.roles import Capability, MemberRole, can

INVITATION_TTL = timedelta(days=30)
_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s.]{2,63}$")

InvitationState = Literal["pending", "accepted", "revoked", "expired"]


@dataclass(frozen=True)
class Invitation:
    id: UUID
    email: str
    role: MemberRole
    state: InvitationState
    clerk_invitation_id: str | None
    invited_by: UUID | None
    created_at: datetime


RefusalCode = Literal[
    "forbidden", "invalid_email", "already_member", "already_invited", "not_found",
    "stale_revision", "last_owner",
]


class TeamChangeRefused(Exception):
    def __init__(self, code: RefusalCode) -> None:
        super().__init__(code)
        self.code: RefusalCode = code


def normalize_email(raw: str) -> str:
    email = raw.strip().lower()
    if len(email) > 320 or not _EMAIL.fullmatch(email):
        raise TeamChangeRefused("invalid_email")
    return email


def check_invitation(
    actor_role: MemberRole,
    email: str,
    members: list[TeamMember],
    pending: list[Invitation],
) -> str:
    """Return the normalized email, or raise if the invitation is refused."""
    if not can(actor_role, Capability.MANAGE_TEAM_ACCOUNTS_BILLING):
        raise TeamChangeRefused("forbidden")
    normalized = normalize_email(email)
    if any(m.state == "active" and (m.email or "").lower() == normalized for m in members):
        raise TeamChangeRefused("already_member")
    if any(i.state == "pending" and i.email == normalized for i in pending):
        raise TeamChangeRefused("already_invited")
    return normalized


def effective_state(invitation: Invitation, members: list[TeamMember],
                    now: datetime) -> InvitationState:
    if invitation.state != "pending":
        return invitation.state
    if any(m.state == "active" and (m.email or "").lower() == invitation.email for m in members):
        return "accepted"
    if now - invitation.created_at >= INVITATION_TTL:
        return "expired"
    return "pending"


def check_revocation(actor_role: MemberRole, invitation: Invitation | None) -> Invitation:
    if not can(actor_role, Capability.MANAGE_TEAM_ACCOUNTS_BILLING):
        raise TeamChangeRefused("forbidden")
    if invitation is None or invitation.state != "pending":
        raise TeamChangeRefused("not_found")
    return invitation


def check_removal(
    actor_role: MemberRole,
    target: TeamMember | None,
    expected_revision: int,
    active_owners: int,
) -> TeamMember:
    """An Owner removes a member. The last active Owner can never be removed, which also
    stops a sole Owner from removing themself."""
    if not can(actor_role, Capability.MANAGE_TEAM_ACCOUNTS_BILLING):
        raise TeamChangeRefused("forbidden")
    if target is None or target.state != "active":
        raise TeamChangeRefused("not_found")
    if target.revision != expected_revision:
        raise TeamChangeRefused("stale_revision")
    if target.role is MemberRole.OWNER and active_owners <= 1:
        raise TeamChangeRefused("last_owner")
    return target
