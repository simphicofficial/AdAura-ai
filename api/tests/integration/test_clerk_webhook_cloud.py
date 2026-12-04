"""Clerk webhook delivery converges on the Supabase Cloud test project under ``adaura_api``."""

import asyncio
import os
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.clerk_inbox import PostgresClerkInbox
from adaura.adapters.team import PostgresTeamStore
from adaura.adapters.tenancy import resolve_member
from adaura.domain.identity.clerk_events import to_projection
from adaura.settings import ApiSettings

pytestmark = pytest.mark.integration


@pytest.fixture
def api_url() -> str:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    url = ApiSettings().database_url
    if url is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL.")
    return url.get_secret_value()


def ms(offset_s: int = 0) -> int:
    return int(datetime.now(UTC).timestamp() * 1000) + offset_s * 1000


def membership_event(
    suffix: str, event_type: str, at: int, role: str = "org:editor"
) -> dict[str, Any]:
    return {
        "type": event_type,
        "object": "event",
        "timestamp": at,
        "data": {
            "id": f"orgmem_hook_{suffix}",
            "role": role,
            "updated_at": at,
            "organization": {"id": f"org_hook_{suffix}", "name": "Hook test", "updated_at": at},
            "public_user_data": {
                "user_id": f"user_hook_{suffix}",
                "identifier": f"{suffix}@example.test",
                "first_name": "Hook",
                "last_name": None,
            },
        },
    }


def test_webhook_delivery_converges(api_url: str) -> None:
    suffix = uuid4().hex[:12]
    org_id, user_id = f"org_hook_{suffix}", f"user_hook_{suffix}"
    created = membership_event(suffix, "organizationMembership.created", ms())
    stale_user = {
        "type": "user.created",
        "object": "event",
        "timestamp": ms(-60),
        "data": {"id": user_id, "first_name": "Old", "updated_at": ms(-60)},
    }
    removed = membership_event(suffix, "organizationMembership.deleted", ms(5))
    stale_update = membership_event(suffix, "organizationMembership.updated", ms(2), "org:owner")

    async def deliver(pool: AsyncConnectionPool, msg_id: str, event: dict[str, Any]) -> None:
        occurred = datetime.fromtimestamp(event["timestamp"] / 1000, tz=UTC)
        await PostgresClerkInbox(pool).receive(
            msg_id, event["type"], occurred, event, to_projection(event)
        )

    async def scenario() -> None:
        async with AsyncConnectionPool(api_url, min_size=1, max_size=2, open=False) as pool:
            # Membership first, then a duplicate, then an older user event: still one Editor.
            await deliver(pool, f"msg_{suffix}_1", created)
            await deliver(pool, f"msg_{suffix}_1", created)
            await deliver(pool, f"msg_{suffix}_2", stale_user)
            async with pool.connection() as conn:
                member = await resolve_member(conn, user_id, org_id)
                assert member is not None and member.role.value == "editor"

            # Removal revokes; an update older than the removal does not restore access.
            await deliver(pool, f"msg_{suffix}_3", removed)
            await deliver(pool, f"msg_{suffix}_4", stale_update)
            async with pool.connection() as conn:
                assert await resolve_member(conn, user_id, org_id) is None
                await conn.execute(
                    "select adaura.project_clerk_organization(%s, 'Hook test', %s, true)",
                    (org_id, datetime.now(UTC)),
                )
                await conn.commit()

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)


def test_api_role_cannot_read_inbox(api_url: str) -> None:
    with psycopg.connect(api_url, autocommit=True) as conn:
        row = conn.execute(
            "select has_table_privilege(current_user, 'adaura.inbox_events', 'select')"
        ).fetchone()
    assert row == (False,)


async def _deliver(pool: AsyncConnectionPool, msg_id: str, event: dict[str, Any]) -> None:
    occurred = datetime.fromtimestamp(event["timestamp"] / 1000, tz=UTC)
    await PostgresClerkInbox(pool).receive(
        msg_id, event["type"], occurred, event, to_projection(event)
    )


async def _tombstone_org(pool: AsyncConnectionPool, org_id: str) -> None:
    async with pool.connection() as conn, conn.transaction():
        await conn.execute(
            "select adaura.project_clerk_organization(%s, 'Hook test', %s, true)",
            (org_id, datetime.now(UTC)),
        )


def test_removal_before_creation_does_not_revive(api_url: str) -> None:
    suffix = uuid4().hex[:12]
    created = membership_event(suffix, "organizationMembership.created", ms())
    removed = membership_event(suffix, "organizationMembership.deleted", ms(5))

    async def scenario() -> None:
        async with AsyncConnectionPool(api_url, min_size=1, max_size=2, open=False) as pool:
            await _deliver(pool, f"msg_{suffix}_del", removed)
            await _deliver(pool, f"msg_{suffix}_new", created)  # Svix retry of a failed .created
            async with pool.connection() as conn:
                found = await resolve_member(conn, f"user_hook_{suffix}", f"org_hook_{suffix}")
            assert found is None
            await _tombstone_org(pool, f"org_hook_{suffix}")

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)


def test_stale_organization_update_after_delete_is_ignored(api_url: str) -> None:
    suffix = uuid4().hex[:12]
    org_id = f"org_hook_{suffix}"
    created = membership_event(suffix, "organizationMembership.created", ms(-10))
    deleted = {
        "type": "organization.deleted",
        "object": "event",
        "timestamp": ms(5),
        "data": {"id": org_id, "deleted": True},
    }
    stale = {
        "type": "organization.updated",
        "object": "event",
        "timestamp": ms(6),
        "data": {"id": org_id, "name": "Revived?", "updated_at": ms(1)},
    }

    async def scenario() -> None:
        async with AsyncConnectionPool(api_url, min_size=1, max_size=2, open=False) as pool:
            await _deliver(pool, f"msg_{suffix}_1", created)
            await _deliver(pool, f"msg_{suffix}_2", deleted)
            await _deliver(pool, f"msg_{suffix}_3", stale)
            async with pool.connection() as conn:
                assert await resolve_member(conn, f"user_hook_{suffix}", org_id) is None

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)


def test_membership_before_user_keeps_newer_email(api_url: str) -> None:
    suffix = uuid4().hex[:12]
    user_id, org_id = f"user_hook_{suffix}", f"org_hook_{suffix}"
    created = membership_event(suffix, "organizationMembership.created", ms())
    older_user = {
        "type": "user.created",
        "object": "event",
        "timestamp": ms(-60),
        "data": {
            "id": user_id,
            "primary_email_address_id": "idn_1",
            "email_addresses": [{"id": "idn_1", "email_address": "old@example.test"}],
            "updated_at": ms(-60),
        },
    }

    async def scenario() -> None:
        async with AsyncConnectionPool(api_url, min_size=1, max_size=2, open=False) as pool:
            await _deliver(pool, f"msg_{suffix}_1", created)
            await _deliver(pool, f"msg_{suffix}_2", older_user)
            async with pool.connection() as conn:
                member = await resolve_member(conn, user_id, org_id)
            assert member is not None
            profile = await PostgresTeamStore(pool).profile(member)
            assert profile.email == f"{suffix}@example.test"
            await _tombstone_org(pool, org_id)

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)


def test_deleted_user_is_not_counted_as_owner(api_url: str) -> None:
    suffix = uuid4().hex[:12]
    org_id = f"org_hook_{suffix}"
    first = membership_event(suffix, "organizationMembership.created", ms(), "org:owner")
    second = membership_event(f"{suffix}2", "organizationMembership.created", ms(), "org:owner")
    second["data"]["organization"]["id"] = org_id
    gone = {
        "type": "user.deleted",
        "object": "event",
        "timestamp": ms(5),
        "data": {"id": f"user_hook_{suffix}2", "deleted": True},
    }

    async def scenario() -> None:
        async with AsyncConnectionPool(api_url, min_size=1, max_size=2, open=False) as pool:
            await _deliver(pool, f"msg_{suffix}_1", first)
            await _deliver(pool, f"msg_{suffix}_2", second)
            await _deliver(pool, f"msg_{suffix}_3", gone)
            async with pool.connection() as conn:
                member = await resolve_member(conn, f"user_hook_{suffix}", org_id)
            assert member is not None
            assert await PostgresTeamStore(pool).active_owner_count(member) == 1
            await _tombstone_org(pool, org_id)

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)
