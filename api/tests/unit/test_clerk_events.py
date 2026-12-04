from datetime import UTC, datetime
from typing import Any

from adaura.domain.identity.clerk_events import (
    EPOCH,
    MembershipProjection,
    OrganizationProjection,
    UserProjection,
    to_projection,
)
from adaura.domain.identity.roles import MemberRole

T_DATA = 1_764_806_400_000  # data.updated_at
T_EVENT = 1_764_806_401_000  # top-level event timestamp


def at(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, tz=UTC)


def event(event_type: str, data: dict[str, Any]) -> dict[str, Any]:
    return {"type": event_type, "object": "event", "timestamp": T_EVENT, "data": data}


def membership_data(role: str = "org:editor") -> dict[str, Any]:
    return {
        "id": "orgmem_1",
        "object": "organization_membership",
        "role": role,
        "updated_at": T_DATA,
        "organization": {"id": "org_1", "name": "Noor Threads", "updated_at": T_DATA - 5000},
        "public_user_data": {
            "user_id": "user_A",
            "identifier": "ayesha@example.test",
            "first_name": "Ayesha",
            "last_name": "Khan",
        },
    }


def test_user_created_uses_primary_email() -> None:
    calls = to_projection(
        event(
            "user.created",
            {
                "id": "user_A",
                "first_name": "Ayesha",
                "last_name": "Khan",
                "primary_email_address_id": "idn_2",
                "email_addresses": [
                    {"id": "idn_1", "email_address": "old@example.test"},
                    {"id": "idn_2", "email_address": "ayesha@example.test"},
                ],
                "updated_at": T_DATA,
            },
        )
    )
    assert calls == [
        UserProjection("user_A", "ayesha@example.test", "Ayesha Khan", at(T_DATA), deleted=False)
    ]


def test_user_deleted_uses_event_timestamp() -> None:
    calls = to_projection(event("user.deleted", {"id": "user_A", "deleted": True}))
    assert calls == [UserProjection("user_A", None, None, at(T_EVENT), deleted=True)]


def test_organization_updated_and_deleted() -> None:
    updated = to_projection(
        event("organization.updated", {"id": "org_1", "name": "Noor", "updated_at": T_DATA})
    )
    deleted = to_projection(event("organization.deleted", {"id": "org_1", "deleted": True}))
    assert updated == [OrganizationProjection("org_1", "Noor", at(T_DATA), deleted=False)]
    assert deleted == [OrganizationProjection("org_1", "", at(T_EVENT), deleted=True)]


def test_membership_created_projects_user_org_and_membership() -> None:
    calls = to_projection(event("organizationMembership.created", membership_data()))
    assert calls == [
        UserProjection("user_A", "ayesha@example.test", "Ayesha Khan", at(T_DATA), deleted=False),
        OrganizationProjection("org_1", "Noor Threads", at(T_DATA - 5000), deleted=False),
        MembershipProjection(
            "orgmem_1", "org_1", "user_A", MemberRole.EDITOR, at(T_DATA), deleted=False
        ),
    ]


def test_membership_deleted_records_removal_even_before_creation() -> None:
    """User and business are inserted only if missing (epoch time never overwrites real data),
    so the removal tombstone is always written and a late .created cannot revive access."""
    calls = to_projection(event("organizationMembership.deleted", membership_data()))
    assert calls == [
        UserProjection("user_A", "ayesha@example.test", "Ayesha Khan", EPOCH, deleted=False),
        OrganizationProjection("org_1", "Noor Threads", EPOCH, deleted=False),
        MembershipProjection("orgmem_1", "org_1", "user_A", None, at(T_EVENT), deleted=True),
    ]


def test_unmapped_role_projects_as_removed() -> None:
    calls = to_projection(event("organizationMembership.updated", membership_data("org:admin")))
    assert calls[-1] == MembershipProjection(
        "orgmem_1", "org_1", "user_A", None, at(T_DATA), deleted=True
    )


def test_unknown_event_type_is_ignored() -> None:
    assert to_projection(event("session.created", {"id": "sess_1"})) == []
