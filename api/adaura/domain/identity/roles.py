"""Owner, Editor and Viewer, and what each may do. Source: PRD "People, business boundary and
permissions". FastAPI and workers enforce these grants for every entry point."""

from enum import StrEnum


class MemberRole(StrEnum):
    OWNER = "owner"
    EDITOR = "editor"
    VIEWER = "viewer"


class Capability(StrEnum):
    VIEW_WORKSPACE = "view_workspace"
    EDIT_BRAND_AND_DRAFTS = "edit_brand_and_drafts"
    APPROVE_PLAN_AND_CONTENT = "approve_plan_and_content"
    AUTHORIZE_SPEND = "authorize_spend"
    PREPARE_SPEND_PROPOSAL = "prepare_spend_proposal"
    MANAGE_TEAM_ACCOUNTS_BILLING = "manage_team_accounts_billing"
    VIEW_CONNECTION_AVAILABILITY = "view_connection_availability"


class UnmappedRole(Exception):
    """A Clerk role key with no AdAura role. Access is refused, never defaulted."""


_CLERK_ROLES = {role.value: role for role in MemberRole}

_GRANTS: dict[MemberRole, frozenset[Capability]] = {
    MemberRole.OWNER: frozenset(Capability),
    MemberRole.EDITOR: frozenset(
        {
            Capability.VIEW_WORKSPACE,
            Capability.EDIT_BRAND_AND_DRAFTS,
            Capability.APPROVE_PLAN_AND_CONTENT,
            Capability.PREPARE_SPEND_PROPOSAL,
            Capability.VIEW_CONNECTION_AVAILABILITY,
        }
    ),
    MemberRole.VIEWER: frozenset(
        {Capability.VIEW_WORKSPACE, Capability.VIEW_CONNECTION_AVAILABILITY}
    ),
}


def map_clerk_role(role: str | None) -> MemberRole:
    """Map ``org:owner``/``owner`` style keys. Anything else raises ``UnmappedRole``."""
    key = (role or "").removeprefix("org:")
    try:
        return _CLERK_ROLES[key]
    except KeyError:
        raise UnmappedRole(role) from None


def clerk_role_key(role: MemberRole) -> str:
    return f"org:{role.value}"


def capabilities(role: MemberRole) -> frozenset[Capability]:
    return _GRANTS[role]


def can(role: MemberRole, capability: Capability) -> bool:
    return capability in _GRANTS[role]


_RANK = {MemberRole.VIEWER: 0, MemberRole.EDITOR: 1, MemberRole.OWNER: 2}


def least_privileged(first: MemberRole, second: MemberRole) -> MemberRole:
    return first if _RANK[first] <= _RANK[second] else second
