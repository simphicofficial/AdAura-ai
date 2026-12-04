"""Two tenants, three roles, through the real API routes and Supabase Cloud RLS (FR-001 to FR-005).

Tokens are signed with the session's throwaway key. Clerk itself is replaced by a directory
that answers from the seeded memberships, so no provider state changes.
"""

import asyncio
import os
import time
from collections.abc import Awaitable, Callable, Iterator
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.clerk_directory import ClerkMembership
from adaura.adapters.team import PostgresTeamStore
from adaura.adapters.tenancy import PostgresMemberStore
from adaura.api.dependencies.auth import IdentityConfig
from adaura.api.errors import install_error_handlers
from adaura.api.routes.identity import router as identity_router
from adaura.settings import ApiSettings
from tests.conftest import TEST_ISSUER, TEST_ORIGIN, ClerkTestKeys, MakeToken
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

pytestmark = pytest.mark.integration

Call = Callable[[httpx.AsyncClient], Awaitable[None]]


class SeededDirectory:
    """Answers like Clerk would for the seeded memberships."""

    def __init__(self, tenants: Tenants) -> None:
        self.tenants = tenants
        self.updates: list[tuple[str, str, str]] = []

    async def get_membership(self, clerk_org_id: str, clerk_user_id: str) -> ClerkMembership | None:
        return self.tenants.find(clerk_org_id, clerk_user_id)

    async def update_membership_role(
        self, clerk_org_id: str, clerk_user_id: str, role_key: str
    ) -> ClerkMembership:
        self.updates.append((clerk_org_id, clerk_user_id, role_key))
        found = self.tenants.find(clerk_org_id, clerk_user_id)
        assert found is not None
        return replace(found, role_key=role_key, updated_at=datetime.now(UTC))


@pytest.fixture
def tenants() -> Iterator[tuple[str, Tenants]]:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    url = ApiSettings().database_url
    if url is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL.")
    api_url = url.get_secret_value()
    seeded = build_tenants()
    asyncio.run(seed(api_url, seeded), loop_factory=asyncio.SelectorEventLoop)
    yield api_url, seeded
    asyncio.run(tombstone(api_url, seeded), loop_factory=asyncio.SelectorEventLoop)


def run_api(url: str, tenants: Tenants, keys: ClerkTestKeys, call: Call) -> SeededDirectory:
    directory = SeededDirectory(tenants)

    async def go() -> None:
        async with AsyncConnectionPool(url, min_size=1, max_size=4, open=False) as pool:
            app = FastAPI()
            install_error_handlers(app)
            app.include_router(identity_router)
            app.state.identity = IdentityConfig(keys.public_pem, TEST_ISSUER, (TEST_ORIGIN,))
            app.state.members = PostgresMemberStore(pool)
            app.state.team = PostgresTeamStore(pool)
            app.state.clerk_directory = directory
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://api") as client:
                await call(client)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)
    return directory


def bearer(make_token: MakeToken, tenants: Tenants, person: str, business: str, **claims: Any):  # type: ignore[no-untyped-def]
    role = tenants.memberships.get((business, person))
    token = make_token(
        sub=tenants.user(person),
        org_id=tenants.org(business),
        org_role=(role.role_key if role else "org:viewer").removeprefix("org:"),
        **claims,
    )
    return {"Authorization": f"Bearer {token}"}


def test_same_user_sees_role_of_active_org(
    tenants: tuple[str, Tenants], clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    url, seeded = tenants

    async def call(client: httpx.AsyncClient) -> None:
        in_a = (await client.get("/v1/me", headers=bearer(make_token, seeded, "u1", "a"))).json()
        in_b = (await client.get("/v1/me", headers=bearer(make_token, seeded, "u1", "b"))).json()
        assert (in_a["role"], in_a["business"]["name"]) == ("owner", "Acceptance business A")
        assert (in_b["role"], in_b["business"]["name"]) == ("viewer", "Acceptance business B")
        assert in_a["user"]["id"] == in_b["user"]["id"]

    run_api(url, seeded, clerk_keys, call)


def test_shared_business_data_visible_to_both_members(
    tenants: tuple[str, Tenants], clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    url, seeded = tenants

    async def call(client: httpx.AsyncClient) -> None:
        lists = []
        for person in ("u1", "u2"):
            response = await client.get(
                "/v1/members", headers=bearer(make_token, seeded, person, "a")
            )
            assert response.status_code == 200
            lists.append(sorted(m["membership_id"] for m in response.json()["members"]))
        assert lists[0] == lists[1] and len(lists[0]) == 3

    run_api(url, seeded, clerk_keys, call)


def test_role_matrix_through_api(
    tenants: tuple[str, Tenants], clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    url, seeded = tenants

    async def call(client: httpx.AsyncClient) -> None:
        owner = bearer(make_token, seeded, "u1", "a")
        listed = (await client.get("/v1/members", headers=owner)).json()["members"]
        viewer = next(m for m in listed if m["role"] == "viewer")
        target = f"/v1/members/{viewer['membership_id']}"
        body = {"role": "editor", "expected_revision": viewer["revision"]}
        for person, status in (("u2", 403), ("u3", 403), ("u1", 200)):
            headers = bearer(make_token, seeded, person, "a")
            response = await client.patch(target, json=body, headers=headers)
            assert response.status_code == status, (person, response.json())
        assert response.json()["membership"]["role"] == "editor"
        assert response.json()["membership"]["revision"] > viewer["revision"]

    directory = run_api(url, seeded, clerk_keys, call)
    assert directory.updates == [(seeded.org("a"), seeded.user("u3"), "org:editor")]


def test_cross_org_membership_id_is_404(
    tenants: tuple[str, Tenants], clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    url, seeded = tenants

    async def call(client: httpx.AsyncClient) -> None:
        listed = (
            await client.get("/v1/members", headers=bearer(make_token, seeded, "u1", "a"))
        ).json()["members"]
        response = await client.patch(
            f"/v1/members/{listed[0]['membership_id']}",
            json={"role": "viewer", "expected_revision": listed[0]["revision"]},
            headers=bearer(make_token, seeded, "u4", "b"),
        )
        assert response.status_code == 404 and response.json()["code"] == "not_found"

    directory = run_api(url, seeded, clerk_keys, call)
    assert directory.updates == []


def test_no_token_401_and_expired_401(
    tenants: tuple[str, Tenants], clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    url, seeded = tenants
    past = int(time.time()) - 600

    async def call(client: httpx.AsyncClient) -> None:
        missing = await client.get("/v1/me")
        expired = await client.get(
            "/v1/me",
            headers=bearer(make_token, seeded, "u1", "a", iat=past, nbf=past, exp=past + 60),
        )
        assert (missing.status_code, missing.json()["code"]) == (401, "session_required")
        assert (expired.status_code, expired.json()["code"]) == (401, "session_expired")

    run_api(url, seeded, clerk_keys, call)


def test_org_not_member_is_403_membership_inactive(
    tenants: tuple[str, Tenants], clerk_keys: ClerkTestKeys, make_token: MakeToken
) -> None:
    url, seeded = tenants

    async def call(client: httpx.AsyncClient) -> None:
        response = await client.get("/v1/me", headers=bearer(make_token, seeded, "u2", "b"))
        assert response.status_code == 403 and response.json()["code"] == "membership_inactive"

    run_api(url, seeded, clerk_keys, call)
