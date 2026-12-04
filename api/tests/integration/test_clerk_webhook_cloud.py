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

    asyncio.run(scenario())


def test_api_role_cannot_read_inbox(api_url: str) -> None:
    with psycopg.connect(api_url, autocommit=True) as conn:
        row = conn.execute(
            "select has_table_privilege(current_user, 'adaura.inbox_events', 'select')"
        ).fetchone()
    assert row == (False,)
