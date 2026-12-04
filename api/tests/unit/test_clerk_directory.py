from datetime import UTC, datetime
from types import SimpleNamespace

from adaura.adapters.clerk_directory import is_not_found, to_membership

MS = 1_764_806_400_000  # 2025-12-04T00:00:00Z


def raw_membership(identifier: str | None, first: str | None, last: str | None) -> SimpleNamespace:
    return SimpleNamespace(
        id="orgmem_1",
        role="org:editor",
        updated_at=MS + 1000,
        organization=SimpleNamespace(id="org_1", name="Noor Threads", updated_at=MS),
        public_user_data=SimpleNamespace(
            user_id="user_A", identifier=identifier, first_name=first, last_name=last
        ),
    )


def test_membership_fields_and_timestamps() -> None:
    membership = to_membership(raw_membership("ayesha@example.test", "Ayesha", "Khan"))
    assert membership.clerk_membership_id == "orgmem_1"
    assert (membership.clerk_org_id, membership.org_name) == ("org_1", "Noor Threads")
    assert membership.org_updated_at == datetime(2025, 12, 4, tzinfo=UTC)
    assert membership.updated_at == datetime(2025, 12, 4, 0, 0, 1, tzinfo=UTC)
    assert membership.user_updated_at == membership.updated_at
    assert (membership.email, membership.display_name) == ("ayesha@example.test", "Ayesha Khan")
    assert membership.role_key == "org:editor"


def test_non_email_identifier_and_missing_names() -> None:
    membership = to_membership(raw_membership("+923001234567", None, None))
    assert membership.email is None
    assert membership.display_name is None


class FakeSdkError(Exception):
    def __init__(self, status_code: int) -> None:
        super().__init__(f"HTTP {status_code}")
        self.status_code = status_code


def test_unknown_organization_means_no_membership() -> None:
    """Clerk answers 404 for a deleted or unknown organization: that is 'not a member'."""
    assert is_not_found(FakeSdkError(404))
    assert not is_not_found(FakeSdkError(500))
    assert not is_not_found(TimeoutError())
