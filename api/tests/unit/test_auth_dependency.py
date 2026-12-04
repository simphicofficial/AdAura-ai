import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID, uuid4

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.clerk_directory import ClerkDirectoryError, ClerkMembership
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import IdentityConfig, current_member
from adaura.api.errors import install_error_handlers
from adaura.domain.identity.roles import MemberRole
from tests.conftest import TEST_ISSUER, TEST_ORIGIN, ClerkTestKeys, MakeToken


def member(role: MemberRole = MemberRole.OWNER) -> Member:
    return Member(
        user_id=uuid4(),
        business_id=uuid4(),
        membership_id=uuid4(),
        role=role,
        clerk_user_id="user_A",
        clerk_org_id="org_1",
    )


@dataclass
class FakeStore:
    found: Member | None = None
    after_projection: Member | None = None
    projected: list[ClerkMembership] = field(default_factory=list)

    async def resolve(self, clerk_user_id: str, clerk_org_id: str) -> Member | None:
        if self.projected:
            return self.after_projection
        return self.found

    async def project(self, membership: ClerkMembership) -> None:
        self.projected.append(membership)


@dataclass
class FakeDirectory:
    membership: ClerkMembership | None = None
    error: bool = False

    async def get_membership(self, clerk_org_id: str, clerk_user_id: str) -> ClerkMembership | None:
        if self.error:
            raise ClerkDirectoryError("Clerk unavailable")
        return self.membership

    async def update_membership_role(
        self, clerk_org_id: str, clerk_user_id: str, role_key: str
    ) -> ClerkMembership:
        raise NotImplementedError


def clerk_membership(role_key: str = "org:owner") -> ClerkMembership:
    return ClerkMembership(
        clerk_membership_id="orgmem_1",
        clerk_org_id="org_1",
        org_name="Noor Threads",
        org_updated_at=datetime(2026, 12, 4, tzinfo=UTC),
        clerk_user_id="user_A",
        email="owner@example.test",
        display_name="Ayesha Khan",
        user_updated_at=datetime(2026, 12, 4, tzinfo=UTC),
        role_key=role_key,
        updated_at=datetime(2026, 12, 4, tzinfo=UTC),
    )


def probe_client(
    keys: ClerkTestKeys, store: FakeStore, directory: FakeDirectory | None
) -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.state.identity = IdentityConfig(
        public_key_pem=keys.public_pem, issuer=TEST_ISSUER, authorized_parties=[TEST_ORIGIN]
    )
    app.state.members = store
    app.state.clerk_directory = directory

    @app.get("/probe")
    async def probe(found: Annotated[Member, Depends(current_member)]) -> dict[str, str]:
        return {"business_id": str(found.business_id), "role": found.role.value}

    return TestClient(app)


def call(client: TestClient, token: str | None) -> tuple[int, dict[str, str], dict[str, str]]:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    response = client.get("/probe", headers=headers)
    return response.status_code, response.json(), dict(response.headers)


def test_missing_bearer_is_401_session_required(clerk_keys: ClerkTestKeys) -> None:
    status, body, _ = call(probe_client(clerk_keys, FakeStore(), FakeDirectory()), None)
    assert (status, body["code"]) == (401, "session_required")
    assert body["request_id"]


def test_expired_token_is_401_session_expired(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    client = probe_client(clerk_keys, FakeStore(found=member()), FakeDirectory())
    status, body, _ = call(client, make_token(exp=1))
    assert (status, body["code"]) == (401, "session_expired")


def test_personal_session_is_403_organization_required(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    client = probe_client(clerk_keys, FakeStore(found=member()), FakeDirectory())
    status, body, _ = call(client, make_token(org_id=None))
    assert (status, body["code"]) == (403, "organization_required")


def test_pending_session_is_403_organization_required(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    client = probe_client(clerk_keys, FakeStore(found=member()), FakeDirectory())
    status, body, _ = call(client, make_token(sts="pending"))
    assert (status, body["code"]) == (403, "organization_required")


def test_unmapped_role_claim_is_403_role_unmapped(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    store = FakeStore(found=member())
    client = probe_client(clerk_keys, store, FakeDirectory())
    status, body, _ = call(client, make_token(org_role="admin"))
    assert (status, body["code"]) == (403, "role_unmapped")


def test_resolved_member_is_returned(clerk_keys: ClerkTestKeys, make_token: MakeToken) -> None:
    found = member(MemberRole.EDITOR)
    status, body, _ = call(
        probe_client(clerk_keys, FakeStore(found=found), FakeDirectory()),
        make_token(org_role="editor"),
    )
    assert status == 200
    assert body == {"business_id": str(found.business_id), "role": "editor"}


def test_lower_local_role_wins_over_token_claim(
    clerk_keys: ClerkTestKeys, make_token: MakeToken, caplog: pytest.LogCaptureFixture
) -> None:
    found = member(MemberRole.VIEWER)
    with caplog.at_level(logging.WARNING):
        status, body, _ = call(
            probe_client(clerk_keys, FakeStore(found=found), FakeDirectory()),
            make_token(org_role="owner"),
        )
    assert (status, body["role"]) == (200, "viewer")
    assert "role_claim_mismatch" in caplog.text


def test_lower_token_role_wins_over_stale_local_role(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    """Demoted in the Clerk dashboard; the webhook has not landed yet (D13)."""
    found = member(MemberRole.OWNER)
    status, body, _ = call(
        probe_client(clerk_keys, FakeStore(found=found), FakeDirectory()),
        make_token(org_role="editor"),
    )
    assert (status, body["role"]) == (200, "editor")


def test_first_login_reconciles_from_clerk(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    reconciled = member()
    store = FakeStore(found=None, after_projection=reconciled)
    directory = FakeDirectory(membership=clerk_membership())
    status, body, _ = call(probe_client(clerk_keys, store, directory), make_token())
    assert status == 200
    assert body["business_id"] == str(reconciled.business_id)
    assert [m.clerk_membership_id for m in store.projected] == ["orgmem_1"]


def test_first_login_with_unmapped_clerk_role_is_403(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    store = FakeStore(found=None, after_projection=member())
    directory = FakeDirectory(membership=clerk_membership("org:admin"))
    status, body, _ = call(probe_client(clerk_keys, store, directory), make_token())
    assert (status, body["code"]) == (403, "role_unmapped")
    assert store.projected == []


def test_unresolvable_membership_is_409_membership_pending(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    store = FakeStore(found=None, after_projection=None)
    directory = FakeDirectory(membership=clerk_membership())
    status, body, headers = call(probe_client(clerk_keys, store, directory), make_token())
    assert (status, body["code"]) == (409, "membership_pending")
    assert headers["retry-after"] == "2"


def test_directory_error_is_409_membership_pending(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    client = probe_client(clerk_keys, FakeStore(found=None), FakeDirectory(error=True))
    status, body, _ = call(client, make_token())
    assert (status, body["code"]) == (409, "membership_pending")


def test_removed_membership_is_denied_with_valid_token(
    clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    client = probe_client(clerk_keys, FakeStore(found=None), FakeDirectory(membership=None))
    status, body, _ = call(client, make_token())
    assert (status, body["code"]) == (403, "membership_inactive")


def test_unconfigured_identity_is_503(make_token: MakeToken) -> None:
    app = FastAPI()
    install_error_handlers(app)
    app.state.identity = None

    @app.get("/probe")
    async def probe(found: Annotated[Member, Depends(current_member)]) -> dict[str, UUID]:
        return {"business_id": found.business_id}

    response = TestClient(app).get("/probe", headers={"Authorization": f"Bearer {make_token()}"})
    assert (response.status_code, response.json()["code"]) == (503, "identity_unavailable")
