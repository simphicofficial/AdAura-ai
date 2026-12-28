"""Campaign records on the Supabase Cloud test project as the real API role (P2.1).

FR-020 snapshot, FR-024 draft creation with a slot, FR-092 isolation, the last-slot race and
the database guards behind the API. Every run seeds fresh businesses; each one gets the
``sandbox_starter`` test plan (3 campaign slots) through ``adaura_test_ops``, a role that may
only call ``adaura.grant_test_entitlement``. Set ``ADAURA_TEST_OPS_DATABASE_URL`` to its pooler
URL on the test project; the tests skip without it. Tests never connect as ``postgres``.
"""

import asyncio
import os
from collections.abc import Awaitable, Callable, Iterator
from dataclasses import replace
from datetime import date
from decimal import Decimal
from uuid import UUID

import psycopg
import pytest
from psycopg import errors as pg_errors
from psycopg_pool import AsyncConnectionPool
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.entitlements import PostgresEntitlementStore
from adaura.adapters.tenancy import Member, resolve_member, tenant_transaction
from adaura.domain.billing.credits import NoCapacity
from adaura.domain.brand.rules import plan_save
from adaura.domain.campaigns.campaigns import (
    CampaignInputs,
    CampaignRefused,
    Objective,
    PresentationMode,
    plan_edit,
)
from adaura.domain.campaigns.lifecycle import CampaignStatus
from adaura.settings import ApiSettings
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

pytestmark = pytest.mark.integration

RACERS = 20
SLOTS = 3
BRAND = {
    "brand_name": "Noor Threads",
    "fashion_category": "Ready-to-wear",
    "product_description": "Embroidered lawn suits",
    "target_audience": "Women 22-45",
    "primary_market": "Lahore",
    "copy_language": "roman_urdu",
    "brand_voice": "Elegant and warm",
    "visual_treatment": "lifestyle",
    "monthly_budget": Decimal("150000"),
}
INPUTS = CampaignInputs("Eid launch", Objective.SALES, "Lawn suit", None,
                        PresentationMode.ON_MODEL)


class OpsSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ADAURA_", env_file=".env", extra="ignore")
    test_ops_database_url: SecretStr | None = None


@pytest.fixture
def urls() -> tuple[str, str]:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    api, ops = ApiSettings().database_url, OpsSettings().test_ops_database_url
    if api is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL.")
    if ops is None:
        pytest.skip("Set ADAURA_TEST_OPS_DATABASE_URL to grant test businesses campaign slots.")
    return api.get_secret_value(), ops.get_secret_value()


@pytest.fixture
def tenants(urls: tuple[str, str]) -> Iterator[Tenants]:
    seeded = build_tenants()
    asyncio.run(seed(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)
    yield seeded
    asyncio.run(tombstone(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)


Scenario = Callable[[AsyncConnectionPool, Tenants], Awaitable[None]]


def run(urls: tuple[str, str], scenario: Scenario, t: Tenants) -> None:
    async def go() -> None:
        async with AsyncConnectionPool(urls[0], min_size=1, max_size=RACERS + 2, open=False,
                                       timeout=30) as pool:
            await scenario(pool, t)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


def grant_slots(ops_url: str, business_id: UUID) -> None:
    with psycopg.connect(ops_url, autocommit=True) as conn:
        conn.execute("select adaura.grant_test_entitlement(%s, 'sandbox_starter', 0, 1, %s)",
                     (business_id, "P2.1 campaign cloud test"))


async def member_of(pool: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with pool.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


async def complete_brand(pool: AsyncConnectionPool, owner: Member, **changes: object) -> int:
    store = PostgresBrandStore(pool)
    current = await store.get(owner)
    plan = plan_save(current, {**BRAND, **changes}, "finish", current.revision, None, owner.role)
    return (await store.save(owner, plan, current.revision)).version


def test_a_campaign_keeps_its_brand_snapshot_and_its_business(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        owner_a, owner_b = await member_of(pool, t, "a", "u1"), await member_of(pool, t, "b", "u4")
        grant_slots(urls[1], owner_a.business_id)
        store = PostgresCampaignStore(pool)

        with pytest.raises(CampaignRefused, match="brand_incomplete"):
            await store.create(owner_a, INPUTS)

        first_version = await complete_brand(pool, owner_a)
        campaign_a = await store.create(owner_a, INPUTS)
        assert campaign_a.status is CampaignStatus.DRAFT and campaign_a.revision == 1
        assert campaign_a.brand_version == first_version
        assert campaign_a.created_by == owner_a.user_id

        # FR-020: a later brand edit reaches only campaigns created after it.
        second_version = await complete_brand(pool, owner_a, brand_voice="Minimal")
        campaign_b = await store.create(owner_a, INPUTS)
        assert campaign_b.brand_version == second_version > first_version
        reloaded = await store.get(owner_a, campaign_a.id)
        assert reloaded is not None and reloaded.brand_version == first_version

        history = await store.history(owner_a, campaign_a.id)
        assert [(h.from_status, h.to_status) for h in history] == [(None, CampaignStatus.DRAFT)]

        # FR-092: business B sees none of A's campaigns, even by ID.
        page = await store.list(owner_b, None, None, 50)
        assert page.campaigns == []
        assert await store.get(owner_b, campaign_a.id) is None
        assert await store.history(owner_b, campaign_a.id) == []
        mine = await store.list(owner_a, None, None, 50)
        assert [c.id for c in mine.campaigns] == [campaign_b.id, campaign_a.id]

    run(urls, scenario, tenants)


def test_edits_compare_revisions_and_record_status_changes(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        owner, editor = await member_of(pool, t, "a", "u1"), await member_of(pool, t, "a", "u2")
        grant_slots(urls[1], owner.business_id)
        await complete_brand(pool, owner)
        store = PostgresCampaignStore(pool)
        created = await store.create(owner, INPUTS)

        plan = plan_edit(created, {"name": "Eid edit"}, created.revision, editor.role)
        edited = await store.update(editor, created.id, plan, created.revision)
        assert edited.revision == 2 and edited.updated_by == editor.user_id

        with pytest.raises(CampaignRefused, match="stale_revision"):
            await store.update(owner, created.id, plan, created.revision)

        async with tenant_transaction(pool, owner) as conn:
            await conn.execute(
                "update adaura.campaigns set status = 'review' where id = %s", (created.id,))
        history = await store.history(owner, created.id)
        assert [h.to_status for h in history] == [CampaignStatus.DRAFT, CampaignStatus.REVIEW]
        assert history[-1].changed_by == owner.user_id

    run(urls, scenario, tenants)


def test_the_briefs_wishes_are_stored_whole_and_stamped_by_the_database(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    """FR-025, D63: audience, dates and budget, shared with the whole team."""

    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        owner, editor = await member_of(pool, t, "a", "u1"), await member_of(pool, t, "a", "u2")
        grant_slots(urls[1], owner.business_id)
        await complete_brand(pool, owner)
        store = PostgresCampaignStore(pool)
        plain = await store.create(owner, INPUTS)
        assert plain.wishes_saved_at is None and plain.planned is None

        wishes = replace(INPUTS, audience="Students", starts_on=date(2027, 1, 4), days=21,
                         budget_minor=400_000, budget_kind="daily", currency="PKR")
        made = await store.create(owner, wishes)
        assert made.inputs == wishes and made.wishes_saved_at is not None
        listed = {c.id: c for c in (await store.list(editor, None, None, 50)).campaigns}
        shown = listed[made.id].planned
        assert shown is not None and (shown.source, shown.total_minor) == ("brief", 8_400_000)
        assert shown.ends_on == date(2027, 1, 24)

        # A name is no wish, so the stamp stays; a new number of days moves it.
        renamed = await store.update(
            editor, made.id, plan_edit(made, {"name": "Eid 2"}, made.revision, editor.role),
            made.revision)
        assert renamed.wishes_saved_at == made.wishes_saved_at
        longer = await store.update(
            editor, made.id, plan_edit(renamed, {"days": 7}, renamed.revision, editor.role),
            renamed.revision)
        assert longer.wishes_saved_at is not None and longer.inputs.days == 7
        assert longer.wishes_saved_at > made.wishes_saved_at

        for statement, error in (
            ("update adaura.campaigns set currency = null where id = %s",
             pg_errors.CheckViolation),
            ("update adaura.campaigns set days = 91 where id = %s", pg_errors.CheckViolation),
            ("update adaura.campaigns set wishes_saved_at = now() where id = %s",
             pg_errors.InsufficientPrivilege),
        ):
            with pytest.raises(error):
                async with tenant_transaction(pool, owner) as conn:
                    await conn.execute(statement, (made.id,))

    run(urls, scenario, tenants)


def test_the_database_refuses_what_the_api_never_sends(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        owner = await member_of(pool, t, "a", "u1")
        grant_slots(urls[1], owner.business_id)
        await complete_brand(pool, owner)
        created = await PostgresCampaignStore(pool).create(owner, INPUTS)

        refused = [
            ("delete from adaura.campaigns where id = %s", pg_errors.InsufficientPrivilege),
            ("update adaura.campaigns set brand_version_id = gen_random_uuid() where id = %s",
             pg_errors.InsufficientPrivilege),
            ("update adaura.campaigns set business_id = gen_random_uuid() where id = %s",
             pg_errors.InsufficientPrivilege),
            ("update adaura.campaigns set status = 'active' where id = %s",
             pg_errors.CheckViolation),
            ("insert into adaura.campaign_status_history (business_id, campaign_id, to_status)"
             " select business_id, id, 'active' from adaura.campaigns where id = %s",
             pg_errors.InsufficientPrivilege),
        ]
        for statement, error in refused:
            with pytest.raises(error):
                async with tenant_transaction(pool, owner) as conn:
                    await conn.execute(statement, (created.id,))

        # The creator comes from the transaction context, not from the statement.
        with pytest.raises(pg_errors.InsufficientPrivilege):
            async with tenant_transaction(pool, owner) as conn:
                await conn.execute(
                    "insert into adaura.campaigns (business_id, brand_version_id, name,"
                    " objective, product_name, presentation_mode, created_by)"
                    " values (%s, %s, 'x', 'sales', 'y', 'on_model', gen_random_uuid())",
                    (owner.business_id, created.brand_version_id))

    run(urls, scenario, tenants)


def test_exactly_one_of_twenty_concurrent_drafts_wins_the_last_slot(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        owner = await member_of(pool, t, "a", "u1")
        grant_slots(urls[1], owner.business_id)
        await complete_brand(pool, owner)
        store = PostgresCampaignStore(pool)
        for _ in range(SLOTS - 1):
            await store.create(owner, INPUTS)

        async def racer() -> bool:
            try:
                await store.create(owner, INPUTS)
                return True
            except NoCapacity:
                return False

        wins = sum(await asyncio.gather(*(racer() for _ in range(RACERS))))
        assert wins == 1
        page = await store.list(owner, None, None, 50)
        assert len(page.campaigns) == SLOTS
        async with tenant_transaction(pool, owner) as conn:
            cursor = await conn.execute(
                "select campaign_slots_used from adaura.quota_usage where business_id = %s",
                (owner.business_id,))
            assert await cursor.fetchone() == (SLOTS,)

    run(urls, scenario, tenants)


def test_an_unused_draft_is_deleted_for_the_whole_team_and_frees_its_place(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    """D66: gone for everyone, its row and history kept, its place free at once."""

    async def scenario(pool: AsyncConnectionPool, t: Tenants) -> None:
        owner, editor = await member_of(pool, t, "a", "u1"), await member_of(pool, t, "a", "u2")
        stranger = await member_of(pool, t, "b", "u4")
        grant_slots(urls[1], owner.business_id)
        await complete_brand(pool, owner)
        store, plan = PostgresCampaignStore(pool), PostgresEntitlementStore(pool)
        drafts = [await store.create(owner, INPUTS) for _ in range(SLOTS)]
        with pytest.raises(NoCapacity):
            await store.create(owner, INPUTS)
        gone = drafts[0]

        assert await store.deletion(stranger, gone.id) is None
        for member, revision, code in ((stranger, 1, "not_found"), (editor, 9, "stale_revision")):
            with pytest.raises(CampaignRefused, match=code):
                await store.delete(member, gone.id, revision)
        asked = await store.deletion(editor, gone.id)
        assert asked is not None
        assert (asked.blocked_by, asked.counts_until, asked.revision) == (None, None, 1)
        assert await store.delete(editor, gone.id, asked.revision) is None

        assert await store.get(owner, gone.id) is None
        listed = (await store.list(owner, None, None, 50)).campaigns
        assert {c.id for c in listed} == {c.id for c in drafts[1:]}
        with pytest.raises(CampaignRefused, match="not_found"):
            await store.delete(editor, gone.id, 2)
        with pytest.raises(CampaignRefused, match="stale_revision"):
            await store.update(owner, gone.id,
                               plan_edit(gone, {"name": "Back"}, 1, owner.role), 1)
        assert await store.history(owner, gone.id), "the records stay"
        assert (await plan.usage(owner)).campaign_slots_used == SLOTS - 1
        await store.create(owner, INPUTS)

        # Nothing but the function can delete, bring back or stop the counting.
        for change in ("deleted_at = now()", "counts_until = null"):
            with pytest.raises(pg_errors.InsufficientPrivilege):
                async with tenant_transaction(pool, owner) as conn:
                    await conn.execute(f"update adaura.campaigns set {change} where id = %s",  # noqa: S608 -- constant text
                                       (drafts[1].id,))

    run(urls, scenario, tenants)
