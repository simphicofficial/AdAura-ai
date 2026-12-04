import pytest

from adaura.domain.identity.roles import (
    Capability,
    MemberRole,
    UnmappedRole,
    can,
    capabilities,
    clerk_role_key,
    map_clerk_role,
)


@pytest.mark.parametrize(
    ("clerk_role", "expected"),
    [
        ("owner", MemberRole.OWNER),
        ("org:owner", MemberRole.OWNER),
        ("org:editor", MemberRole.EDITOR),
        ("editor", MemberRole.EDITOR),
        ("viewer", MemberRole.VIEWER),
        ("org:viewer", MemberRole.VIEWER),
    ],
)
def test_clerk_role_mapping(clerk_role: str, expected: MemberRole) -> None:
    assert map_clerk_role(clerk_role) is expected


@pytest.mark.parametrize("clerk_role", ["admin", "org:admin", "org:member", "", None, "OWNER"])
def test_unknown_role_fails_closed(clerk_role: str | None) -> None:
    with pytest.raises(UnmappedRole):
        map_clerk_role(clerk_role)


def test_capability_matrix() -> None:
    assert capabilities(MemberRole.OWNER) == frozenset(Capability)
    assert capabilities(MemberRole.EDITOR) == {
        Capability.VIEW_WORKSPACE,
        Capability.EDIT_BRAND_AND_DRAFTS,
        Capability.APPROVE_PLAN_AND_CONTENT,
        Capability.PREPARE_SPEND_PROPOSAL,
        Capability.VIEW_CONNECTION_AVAILABILITY,
    }
    assert capabilities(MemberRole.VIEWER) == {
        Capability.VIEW_WORKSPACE,
        Capability.VIEW_CONNECTION_AVAILABILITY,
    }


def test_only_owner_manages_team() -> None:
    assert can(MemberRole.OWNER, Capability.MANAGE_TEAM_ACCOUNTS_BILLING)
    assert not can(MemberRole.EDITOR, Capability.MANAGE_TEAM_ACCOUNTS_BILLING)
    assert not can(MemberRole.VIEWER, Capability.MANAGE_TEAM_ACCOUNTS_BILLING)


def test_owner_has_seven_capabilities() -> None:
    assert len(Capability) == 7


def test_clerk_role_key_round_trips() -> None:
    for role in MemberRole:
        assert map_clerk_role(clerk_role_key(role)) is role
    assert clerk_role_key(MemberRole.EDITOR) == "org:editor"
