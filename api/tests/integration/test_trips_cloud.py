"""What a request pays for a distant database: its network trips, counted on the Supabase
Cloud test project through the pool production uses. The same tests hold the tenant context to
its transaction, because the commands are sent together and nothing may leak between them."""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import date
from uuid import uuid4

import psycopg
import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters import postgres
from adaura.adapters.entitlements import PostgresEntitlementStore
from adaura.adapters.occasions import PostgresOccasionStore
from adaura.adapters.postgres import UNTESTED_SECONDS, database_pool, together
from adaura.adapters.tenancy import (
    Member,
    PostgresMemberStore,
    business_transaction,
    tenant_read,
    tenant_transaction,
)
from adaura.adapters.workspace import PostgresWorkspaceStore
from adaura.domain.planning.occasions import DEFAULT_SETTINGS, Settings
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


def test_a_connection_stays_open_and_is_tested_only_after_a_pause(
    urls: tuple[str, str], tenants: Tenants, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def scenario() -> None:
        now = 1_000.0
        monkeypatch.setattr(postgres, "monotonic", lambda: now)
        async with counted(urls[0]) as (url, trips), database_pool(url, 1) as pool:
            async def resolve() -> int:
                trips.take()
                assert await PostgresMemberStore(pool).resolve(
                    tenants.user("u1"), tenants.org("a")) is not None
                while not pool.get_stats()["pool_available"]:  # noqa: ASYNC110 -- the pool has no event for it
                    await asyncio.sleep(0.01)  # the pool takes it back in the background
                return trips.take()

            await resolve()
            assert await resolve() == 1  # used a moment ago: trusted
            now += UNTESTED_SECONDS + 1
            assert await resolve() == 2  # idle for a while: tested first
            trips.cut()
            now += UNTESTED_SECONDS + 1
            assert await resolve() > 2  # the dropped connection was replaced, not used

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)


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


def test_reads_made_together_cost_two_trips_however_many_they_are(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, trips: Trips, member: Member) -> None:
        async def number(conn: psycopg.AsyncConnection, value: int) -> int:
            row = await (await conn.execute("select %s::int", (value,))).fetchone()
            assert row is not None
            return int(row[0])

        async with tenant_read(pool, member) as conn:
            found = await together(conn, context(conn), number(conn, 1), number(conn, 2),
                                   number(conn, 3))
        assert found == ((str(member.business_id), str(member.user_id)), 1, 2, 3)
        assert trips.take() == 2  # everything with its context, then the end of the read
        async with pool.connection() as conn:
            assert await context(conn) == ("", "")
        trips.take()
        # The same loaders inside a change: the reads still travel together.
        async with tenant_transaction(pool, member) as conn:
            assert await together(conn, number(conn, 1), number(conn, 2), number(conn, 3)) == (
                1, 2, 3)
        assert trips.take() <= 4

    run(urls, tenants, scenario)


def test_the_frame_of_every_screen_and_the_calendar_are_one_read_each(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, trips: Trips, member: Member) -> None:
        summary = await PostgresWorkspaceStore(pool).summary(member)
        assert trips.take() == 2
        assert summary.business_name == "Acceptance business A"
        assert (summary.usage, summary.unread_notifications, summary.last_event_id) == (
            await PostgresEntitlementStore(pool).usage(member), 0, 0)
        trips.take()

        def january(settings: Settings) -> tuple[date, date]:
            assert settings == DEFAULT_SETTINGS
            return date(2027, 1, 1), date(2027, 1, 31)

        page = await PostgresOccasionStore(pool).page(member, january)
        assert trips.take() == 3  # the window needs the business's time zone first
        assert page.brand_name == "Acceptance business A" and page.calendar.catalog
        assert page.window == january(page.calendar.settings)

    run(urls, tenants, scenario)


def test_a_failed_read_says_what_failed_and_frees_the_connection(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, trips: Trips, member: Member) -> None:
        async def broken(conn: psycopg.AsyncConnection) -> None:
            await (await conn.execute("select 1 / 0")).fetchone()

        for order in (0, 1):
            with pytest.raises(psycopg.errors.DivisionByZero):
                async with tenant_read(pool, member) as conn:
                    loaders = [broken(conn), context(conn)]
                    await together(conn, loaders[order], loaders[1 - order])
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            async with tenant_read(pool, member) as conn:
                await conn.execute("update adaura.notifications set read_at = now()")
        with pytest.raises(LookupError, match="not here"):
            async with tenant_read(pool, member) as conn:
                raise LookupError("not here")
        async with tenant_read(pool, member) as conn:
            assert (await context(conn))[0] == str(member.business_id)
        async with pool.connection() as conn:
            assert await context(conn) == ("", "")

    run(urls, tenants, scenario)
