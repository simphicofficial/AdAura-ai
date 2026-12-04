"""Brand profile under the real runtime role on the Supabase Cloud test project (FR-016 to FR-020).

Needs the ``20261204182917_brand_foundation`` migration applied to the test project.
"""

import asyncio
import os
from collections.abc import Awaitable, Callable, Iterator
from decimal import Decimal
from typing import Any

import psycopg
import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.tenancy import Member, resolve_member, tenant_transaction
from adaura.domain.brand.profile import BrandFields, BrandState, CopyLanguage, SetupState
from adaura.domain.brand.rules import BrandRefused, plan_save
from adaura.domain.identity.roles import MemberRole
from adaura.settings import ApiSettings
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

pytestmark = pytest.mark.integration


@pytest.fixture
def api_url() -> str:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    url = ApiSettings().database_url
    if url is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL.")
    return url.get_secret_value()


@pytest.fixture
def tenants(api_url: str) -> Iterator[Tenants]:
    seeded = build_tenants()
    asyncio.run(seed(api_url, seeded), loop_factory=asyncio.SelectorEventLoop)
    yield seeded
    asyncio.run(tombstone(api_url, seeded), loop_factory=asyncio.SelectorEventLoop)


Scenario = Callable[[AsyncConnectionPool, Tenants], Awaitable[None]]


def run(url: str, scenario: Scenario, t: Tenants) -> None:
    async def go() -> None:
        async with AsyncConnectionPool(url, min_size=1, max_size=4, open=False) as pool:
            await scenario(pool, t)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


async def member_of(pool: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with pool.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


def save(store: PostgresBrandStore, member: Member, current: BrandState, **changes: Any) -> Any:
    plan = plan_save(current, changes, "save", current.revision, None, member.role)
    return store.save(member, plan, current.revision)


def test_brand_is_isolated_between_businesses(api_url: str, tenants: Tenants) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        store = PostgresBrandStore(pool)
        owner_a = await member_of(pool, t, "a", "u1")
        owner_b = await member_of(pool, t, "b", "u4")

        fresh = await store.get(owner_a)
        assert fresh.setup_state is SetupState.NOT_STARTED and fresh.revision == 0
        assert fresh.fields.brand_name == "Acceptance business A"

        budget = Decimal("5000")
        saved = await save(store, owner_a, fresh, brand_name="Noor", monthly_budget=budget)
        assert saved.revision == 1 and saved.version == 1

        other = await store.get(owner_b)
        assert other.revision == 0 and other.fields.brand_name == "Acceptance business B"

        async with tenant_transaction(pool, owner_b) as conn:
            cursor = await conn.execute("select count(*) from adaura.brand_profiles")
            assert await cursor.fetchone() == (0,)
            cursor = await conn.execute("select count(*) from adaura.brand_versions")
            assert await cursor.fetchone() == (0,)

    run(api_url, scenario, tenants)


def test_viewer_write_is_refused_by_the_rules_and_the_audit_row_is_written(
    api_url: str, tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        store = PostgresBrandStore(pool)
        viewer = await member_of(pool, t, "a", "u3")
        editor = await member_of(pool, t, "a", "u2")
        assert viewer.role is MemberRole.VIEWER

        current = await store.get(viewer)
        with pytest.raises(BrandRefused) as refused:
            plan_save(current, {"brand_name": "x"}, "save", 0, None, viewer.role)
        assert refused.value.code == "forbidden"

        await save(store, editor, current, brand_name="By editor", copy_language=CopyLanguage.URDU)
        async with tenant_transaction(pool, viewer) as conn:
            cursor = await conn.execute(
                "select count(*) from adaura.audit_log where action = 'brand.saved'"
                " and actor_user_id = %s",
                (editor.user_id,),
            )
            assert await cursor.fetchone() == (1,)

    run(api_url, scenario, tenants)


def test_concurrent_saves_with_one_revision_leave_exactly_one_winner(
    api_url: str, tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        store = PostgresBrandStore(pool)
        owner = await member_of(pool, t, "a", "u1")
        first = await save(store, owner, await store.get(owner), brand_name="Start")

        async def attempt(name: str) -> str:
            try:
                await save(store, owner, first, brand_name=name)
            except BrandRefused as refusal:
                return refusal.code
            return "saved"

        outcomes = sorted(await asyncio.gather(attempt("One"), attempt("Two")))
        assert outcomes == ["saved", "stale_revision"]
        final = await store.get(owner)
        assert final.revision == first.revision + 1 and final.version == first.version + 1

    run(api_url, scenario, tenants)


def test_versions_are_append_only_and_complete_state_persists(
    api_url: str, tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        store = PostgresBrandStore(pool)
        owner = await member_of(pool, t, "a", "u1")
        full = BrandFields(
            brand_name="Noor Threads",
            fashion_category="Ready-to-wear",
            product_description="Lawn suits",
            target_audience="Women 22-45",
            primary_market="Lahore",
            copy_language=CopyLanguage.ENGLISH,
            brand_voice="Warm",
            visual_treatment=None,
            monthly_budget=Decimal("100"),
        )
        current = await store.get(owner)
        values = {k: v for k, v in vars(full).items() if v is not None}
        values["visual_treatment"] = "studio"
        plan = plan_save(current, values, "finish", 0, None, owner.role)
        done = await store.save(owner, plan, 0)
        assert done.setup_state is SetupState.COMPLETE and done.version == 1

        again = await store.get(owner)
        assert again.setup_state is SetupState.COMPLETE
        assert again.fields.monthly_budget == Decimal("100.00")

        async with tenant_transaction(pool, owner) as conn:
            cursor = await conn.execute("select count(*) from adaura.brand_versions")
            assert await cursor.fetchone() == (1,)
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                await conn.execute("update adaura.brand_versions set version = version + 1")
        async with tenant_transaction(pool, owner) as conn:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                await conn.execute("delete from adaura.brand_versions")

    run(api_url, scenario, tenants)
