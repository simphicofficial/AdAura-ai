"""What a request pays for a distant database: its network trips, counted on the Supabase
Cloud test project through the pool production uses. The same tests hold the tenant context to
its transaction, because the commands are sent together and nothing may leak between them."""

import asyncio
from collections.abc import Awaitable, Callable
from uuid import uuid4

import psycopg
import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.postgres import database_pool
from adaura.adapters.tenancy import (
    Member,
    PostgresMemberStore,
    business_transaction,
    tenant_transaction,
)
from tests.fixtures.tenants import Tenants
from tests.fixtures.trips import Trips, counted
from tests.integration.test_platform_cloud import member_of, tenants, urls

pytestmark = pytest.mark.integration
__all__ = ["tenants", "urls"]  # fixtures

Scenario = Callable[[AsyncConnectionPool, Trips, Member], Awaitable[None]]
CONTEXT = ("select coalesce(current_setting('adaura.business_id', true), ''),"
           " coalesce(current_setting('adaura.user_id', true), '')")


def run(urls: tuple[str, str], t: Tenants, scenario: Scenario) -> None:
    async def go() -> None:
        async with counted(urls[0]) as (url, trips), database_pool(url, 1) as pool:
            member = await member_of(pool, t, "a", "u1")
            trips.take()
            await scenario(pool, trips, member)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


async def context(conn: psycopg.AsyncConnection) -> tuple[str, str]:
    row = await (await conn.execute(CONTEXT)).fetchone()
    assert row is not None
    return row[0], row[1]


def test_the_sign_in_lookup_is_one_trip(urls: tuple[str, str], tenants: Tenants) -> None:
    async def scenario(pool: AsyncConnectionPool, trips: Trips, member: Member) -> None:
        found = await PostgresMemberStore(pool).resolve(member.clerk_user_id, member.clerk_org_id)
        assert found == member
        assert trips.take() == 1

    run(urls, tenants, scenario)


def test_a_tenant_transaction_adds_two_trips_and_leaves_no_context(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, trips: Trips, member: Member) -> None:
        async with tenant_transaction(pool, member) as conn:
            assert await context(conn) == (str(member.business_id), str(member.user_id))
        assert trips.take() == 3  # begin with the context, the query, commit
        async with pool.connection() as conn:
            assert await context(conn) == ("", "")
        trips.take()
        async with business_transaction(pool, member.business_id) as conn:
            assert await context(conn) == (str(member.business_id), "")
        assert trips.take() == 3
        async with pool.connection() as conn:
            assert await context(conn) == ("", "")

    run(urls, tenants, scenario)


def test_a_tenant_transaction_commits_or_rolls_back_as_one(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, trips: Trips, member: Member) -> None:
        kept, dropped, undone = uuid4(), uuid4(), uuid4()

        async def write(conn: psycopg.AsyncConnection, name: object) -> None:
            await conn.execute(
                "insert into adaura.audit_log (business_id, actor_user_id, actor_role, action,"
                " target_type, target_id, details)"
                " values (%s, %s, 'owner', 'test.trips', 'test', %s, '{}')",
                (member.business_id, member.user_id, str(name)))

        async with tenant_transaction(pool, member) as conn:
            await write(conn, kept)
            with pytest.raises(psycopg.errors.DivisionByZero):
                async with conn.transaction():
                    await write(conn, undone)
                    await conn.execute("select 1 / 0")
        with pytest.raises(RuntimeError, match="stop"):
            async with tenant_transaction(pool, member) as conn:
                await write(conn, dropped)
                raise RuntimeError("stop")
        async with tenant_transaction(pool, member) as conn:
            cursor = await conn.execute(
                "select target_id from adaura.audit_log where action = 'test.trips'")
            assert [row[0] for row in await cursor.fetchall()] == [str(kept)]

    run(urls, tenants, scenario)
