"""Row-level security under the real runtime roles on the Supabase Cloud test project."""

import asyncio
import os
from collections.abc import Iterator
from datetime import UTC, datetime
from uuid import uuid4

import psycopg
import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.clerk_directory import ClerkMembership
from adaura.adapters.tenancy import Member, project_membership, resolve_member, tenant_transaction
from adaura.settings import ApiSettings, WorkerSettings

pytestmark = pytest.mark.integration


@pytest.fixture
def api_url() -> str:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    url = ApiSettings().database_url
    if url is None or WorkerSettings().worker_database_url is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL and ADAURA_WORKER_DATABASE_URL.")
    return url.get_secret_value()


def membership(suffix: str, org: str, role_key: str = "org:owner") -> ClerkMembership:
    now = datetime.now(UTC)
    return ClerkMembership(
        clerk_membership_id=f"orgmem_test_{org}_{suffix}",
        clerk_org_id=f"org_test_{org}_{suffix}",
        org_name=f"Test business {org}",
        org_updated_at=now,
        clerk_user_id=f"user_test_{suffix}",
        email=f"{suffix}@example.test",
        display_name="Test member",
        user_updated_at=now,
        role_key=role_key,
        updated_at=now,
    )


@pytest.fixture
def two_members(api_url: str) -> Iterator[tuple[str, Member, Member]]:
    """The same test user is Owner in business A and Viewer in business B."""
    suffix = uuid4().hex[:12]
    a, b = membership(suffix, "a"), membership(suffix, "b", "org:viewer")

    async def seed() -> tuple[Member, Member]:
        async with await psycopg.AsyncConnection.connect(api_url) as conn:
            async with conn.transaction():
                await project_membership(conn, a)
                await project_membership(conn, b)
            found_a = await resolve_member(conn, a.clerk_user_id, a.clerk_org_id)
            found_b = await resolve_member(conn, b.clerk_user_id, b.clerk_org_id)
        assert found_a is not None and found_b is not None
        return found_a, found_b

    member_a, member_b = asyncio.run(seed(), loop_factory=asyncio.SelectorEventLoop)
    yield api_url, member_a, member_b
    # Test rows stay as removed tombstones: runtime roles cannot delete identity records.
    removed = datetime.now(UTC)

    async def tombstone() -> None:
        async with await psycopg.AsyncConnection.connect(api_url) as conn, conn.transaction():
            for item in (a, b):
                await conn.execute(
                    "select adaura.project_clerk_organization(%s, %s, %s, true)",
                    (item.clerk_org_id, item.org_name, removed),
                )

    asyncio.run(tombstone(), loop_factory=asyncio.SelectorEventLoop)


def test_tenant_transaction_scopes_rls(two_members: tuple[str, Member, Member]) -> None:
    url, member_a, member_b = two_members
    assert member_a.role.value == "owner" and member_b.role.value == "viewer"

    async def check() -> None:
        async with AsyncConnectionPool(url, min_size=1, max_size=2, open=False) as pool:
            async with tenant_transaction(pool, member_a) as conn:
                cursor = await conn.execute("select business_id from adaura.memberships")
                assert {row[0] for row in await cursor.fetchall()} == {member_a.business_id}
                cursor = await conn.execute("select id from adaura.businesses")
                assert [row[0] for row in await cursor.fetchall()] == [member_a.business_id]

            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                async with tenant_transaction(pool, member_a) as conn:
                    await conn.execute(
                        "insert into adaura.audit_log (business_id, action, target_type)"
                        " values (%s, 'test', 'test')",
                        (member_b.business_id,),
                    )

            async with pool.connection() as conn:
                cursor = await conn.execute("select count(*) from adaura.memberships")
                assert (await cursor.fetchone()) == (0,)
                cursor = await conn.execute("select current_setting('adaura.business_id', true)")
                assert (await cursor.fetchone()) in {("",), (None,)}

    asyncio.run(check(), loop_factory=asyncio.SelectorEventLoop)


def test_no_public_function_execute(api_url: str) -> None:
    """Convention from migration 20261204082627: PUBLIC executes no adaura function."""
    with psycopg.connect(api_url, autocommit=True) as conn:
        rows = conn.execute(
            "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace"
            " where n.nspname = 'adaura' and has_function_privilege('public', p.oid, 'execute')"
        ).fetchall()
        worker_only = conn.execute(
            "select has_function_privilege('adaura_api', 'adaura.claim_outbox(integer, interval)',"
            " 'execute')"
        ).fetchone()
    assert rows == []
    assert worker_only == (False,)
