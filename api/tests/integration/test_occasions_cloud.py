"""Occasion calendar on the Supabase Cloud test project as the real runtime roles (P2.2).

FR-034 override scoping, FR-035 custom-occasion isolation, D28 settings and the FR-038 alert
scan as ``adaura_worker``. Tests never connect as ``postgres``.
"""

import asyncio
import os
from collections.abc import Awaitable, Callable, Iterator
from datetime import UTC, date, datetime, timedelta

import pytest
from psycopg import errors as pg_errors
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.notifications import PostgresNotificationStore
from adaura.adapters.occasions import PostgresOccasionStore
from adaura.adapters.tenancy import Member, resolve_member, tenant_transaction
from adaura.domain.planning.occasions import (
    CustomInput,
    OccasionRefused,
    Region,
    expand,
    plan_override,
)
from adaura.settings import ApiSettings, WorkerSettings
from adaura.workers.occasions import scan_occasion_alerts
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

pytestmark = pytest.mark.integration

# 20:00 UTC on 5 March 2026 is 6 March in Karachi: Eid-ul-Fitr 1447 (20 March) is 14 days out.
NOW = datetime(2026, 3, 5, 20, 0, tzinfo=UTC)
MARCH = (date(2026, 3, 1), date(2026, 3, 31))


@pytest.fixture
def urls() -> tuple[str, str]:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    api, worker = ApiSettings().database_url, WorkerSettings().worker_database_url
    if api is None or worker is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL and ADAURA_WORKER_DATABASE_URL.")
    return api.get_secret_value(), worker.get_secret_value()


@pytest.fixture
def tenants(urls: tuple[str, str]) -> Iterator[Tenants]:
    seeded = build_tenants()
    asyncio.run(seed(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)
    yield seeded
    asyncio.run(tombstone(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)


Scenario = Callable[[AsyncConnectionPool, AsyncConnectionPool, Tenants], Awaitable[None]]


def run(urls: tuple[str, str], scenario: Scenario, t: Tenants) -> None:
    async def go() -> None:
        async with (
            AsyncConnectionPool(urls[0], min_size=1, max_size=4, open=False, timeout=30) as api,
            AsyncConnectionPool(urls[1], min_size=1, max_size=4, open=False, timeout=30) as wk,
        ):
            await scenario(api, wk, t)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


async def member_of(pool: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with pool.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


async def shown(store: PostgresOccasionStore, member: Member, key: str):  # type: ignore[no-untyped-def]
    calendar = await store.calendar(member, *MARCH)
    found = expand(calendar.catalog, calendar.customs, calendar.overrides,
                   calendar.settings.region, MARCH, date(2026, 3, 6))
    return [o for o in found if o.key == key or (key == "custom" and o.custom)]


def test_an_override_changes_one_business_and_keeps_the_estimate(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, _: AsyncConnectionPool, t: Tenants) -> None:
        owner_a, owner_b = await member_of(api, t, "a", "u1"), await member_of(api, t, "b", "u4")
        store = PostgresOccasionStore(api)
        calendar = await store.calendar(owner_a, *MARCH)
        eid = next(o for o in calendar.catalog if o.key == "eid_ul_fitr")
        assert len(calendar.catalog) == 18

        await store.set_override(owner_a, plan_override(eid, "1447", date(2026, 3, 21)))
        [mine] = await shown(store, owner_a, "eid_ul_fitr")
        assert (mine.date, mine.source, mine.estimated_date) == (
            date(2026, 3, 21), "override", date(2026, 3, 20))
        [theirs] = await shown(store, owner_b, "eid_ul_fitr")
        assert (theirs.date, theirs.source) == (date(2026, 3, 20), "estimate")

        # Moving it again updates the same row; B cannot clear A's override.
        await store.set_override(owner_a, plan_override(eid, "1447", date(2026, 3, 19)))
        assert (await shown(store, owner_a, "eid_ul_fitr"))[0].date == date(2026, 3, 19)
        assert not await store.clear_override(owner_b, eid.id, "1447")
        assert await store.clear_override(owner_a, eid.id, "1447")
        assert (await shown(store, owner_a, "eid_ul_fitr"))[0].source == "estimate"

    run(urls, scenario, tenants)


def test_custom_occasions_and_settings_stay_in_their_business(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, _: AsyncConnectionPool, t: Tenants) -> None:
        owner_a, editor_a = await member_of(api, t, "a", "u1"), await member_of(api, t, "a", "u2")
        owner_b = await member_of(api, t, "b", "u4")
        store = PostgresOccasionStore(api)

        created = await store.create_custom(editor_a, CustomInput(
            "Spring edit", date(2026, 3, 15), None, None, ("#SpringEdit",), 7, None))
        assert [o.occasion_id for o in await shown(store, owner_a, "custom")] == [created.id]
        assert await shown(store, owner_b, "custom") == []
        assert not await store.delete_custom(owner_b, created.id)
        assert await store.delete_custom(editor_a, created.id)

        assert (await store.settings(owner_a)).revision == 0
        saved = await store.save_settings(owner_a, Region.IN, "Asia/Kolkata", 0)
        assert (saved.region, saved.revision) == (Region.IN, 1)
        with pytest.raises(OccasionRefused, match="stale_revision"):
            await store.save_settings(owner_a, Region.BD, "Asia/Dhaka", 0)
        with pytest.raises(OccasionRefused, match="invalid_timezone"):
            await store.save_settings(owner_a, Region.BD, "Mars/Base", 1)
        assert (await store.settings(owner_b)).revision == 0

    run(urls, scenario, tenants)


def test_the_database_refuses_what_the_api_never_sends(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, _: AsyncConnectionPool, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        refused = [
            ("update adaura.occasions set name = 'x' where key = 'eid_ul_fitr'",
             pg_errors.InsufficientPrivilege),
            ("insert into adaura.occasions (key, name, kind, regions, rule, lead_days, tone)"
             " values ('x', 'x', 'fixed', '{PK}', '{}', 1, 'x')",
             pg_errors.InsufficientPrivilege),
            ("insert into adaura.occasion_alerts (business_id, business_occasion_id, occurrence,"
             " kind, occasion_date) values (%(b)s, gen_random_uuid(), '2026', 'upcoming_14d',"
             " current_date)", pg_errors.InsufficientPrivilege),
            ("insert into adaura.business_occasions (business_id, name, starts_on, created_by)"
             " values (%(b)s, 'x', current_date, gen_random_uuid())",
             pg_errors.InsufficientPrivilege),
            ("insert into adaura.occasion_overrides (business_id, occasion_id, occurrence,"
             " override_date, estimated_date) select %(b)s, id, '1447', date '2026-03-27',"
             " date '2026-03-20' from adaura.occasions where key = 'eid_ul_fitr'",
             pg_errors.CheckViolation),
            ("insert into adaura.business_settings (business_id, timezone)"
             " values (%(b)s, 'Mars/Base')", pg_errors.InvalidParameterValue),
        ]
        for statement, error in refused:
            with pytest.raises(error):
                async with tenant_transaction(api, owner) as conn:
                    await conn.execute(statement, {"b": owner.business_id})

    run(urls, scenario, tenants)


def test_the_alert_scan_notifies_planners_once(urls: tuple[str, str], tenants: Tenants) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        owner, editor = await member_of(api, t, "a", "u1"), await member_of(api, t, "a", "u2")
        viewer, owner_b = await member_of(api, t, "a", "u3"), await member_of(api, t, "b", "u4")
        store = PostgresOccasionStore(api)
        # Day 14 (Eid) and day 13 (Chand Raat) are in; a custom occasion on day 15 is out.
        await store.create_custom(owner, CustomInput(
            "Too far", date(2026, 3, 6) + timedelta(days=15), None, None, (), 14, None))

        first = await scan_occasion_alerts(worker, NOW, only={owner.business_id})
        again = await scan_occasion_alerts(worker, NOW, only={owner.business_id})
        assert first == {"businesses": 1, "alerts": 2, "errors": 0}
        assert again == {"businesses": 1, "alerts": 0, "errors": 0}

        notices = PostgresNotificationStore(api)
        for planner in (owner, editor):
            titles = sorted(n.title for n in await notices.list(planner, False, 20))
            assert titles == ["Chand Raat is in 13 days", "Eid-ul-Fitr is in 14 days"]
        assert await notices.list(viewer, False, 20) == []
        assert await notices.list(owner_b, False, 20) == []

    run(urls, scenario, tenants)
