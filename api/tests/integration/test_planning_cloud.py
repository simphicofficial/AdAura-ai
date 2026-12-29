"""Planning and G1 on the Supabase Cloud test project as the real runtime roles (P2.3).

The API store runs as ``adaura_api``; the planning worker, its LangGraph checkpoints and the
fixture planner run as ``adaura_worker``. Covers: one credit per stored plan (FR-028, D23), the
G1 decision guards (role, stale version, fingerprint), a redraft after rejection resumed by a
fresh runtime with its own checkpoint pool (restart), a redelivered job running once, tenant
isolation, a material edit withdrawing the approval (FR-095) and the checkpoint schema closed
to the API. Needs ``ADAURA_TEST_OPS_DATABASE_URL`` to grant test credits. Never ``postgres``.
"""

import asyncio
import os
from collections.abc import Awaitable, Callable, Iterator
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

import psycopg
import pytest
from psycopg import errors as pg_errors
from psycopg_pool import AsyncConnectionPool
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from adaura.adapters.ai.planner import FixturePlanner, UnavailablePlanner
from adaura.adapters.ai_usage import PostgresUsageMeter
from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.brand_context import PostgresBrandContextReader
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.checkpointer import checkpoint_pool, postgres_checkpointer
from adaura.adapters.entitlements import PostgresEntitlementStore
from adaura.adapters.planning import PlanRefused, PostgresPlanStore
from adaura.adapters.tenancy import Member, resolve_member, tenant_transaction
from adaura.domain.brand.rules import plan_save
from adaura.domain.campaigns.campaigns import (
    CampaignInputs,
    CampaignRefused,
    Objective,
    PresentationMode,
    plan_edit,
)
from adaura.domain.planning.plans import PlanRequest
from adaura.settings import ApiSettings, WorkerSettings
from adaura.workers.backups import Lineup
from adaura.workers.planning import PlanningRuntime
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

pytestmark = pytest.mark.integration

CREDITS = 4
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
INPUTS = CampaignInputs("Winter launch", Objective.SALES, "Wool shawl", None,
                        PresentationMode.PRODUCT_ONLY)


class OpsSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ADAURA_", env_file=".env", extra="ignore")
    test_ops_database_url: SecretStr | None = None


@pytest.fixture
def urls() -> tuple[str, str, str]:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    api, worker = ApiSettings().database_url, WorkerSettings().worker_database_url
    ops = OpsSettings().test_ops_database_url
    if api is None or worker is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL and ADAURA_WORKER_DATABASE_URL.")
    if ops is None:
        pytest.skip("Set ADAURA_TEST_OPS_DATABASE_URL to grant test businesses credits.")
    return api.get_secret_value(), worker.get_secret_value(), ops.get_secret_value()


@pytest.fixture
def tenants(urls: tuple[str, str, str]) -> Iterator[Tenants]:
    seeded = build_tenants()
    asyncio.run(seed(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)
    yield seeded
    asyncio.run(tombstone(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)


Scenario = Callable[[AsyncConnectionPool, AsyncConnectionPool, Tenants], Awaitable[None]]


def run(urls: tuple[str, str, str], scenario: Scenario, t: Tenants) -> None:
    async def go() -> None:
        async with (
            AsyncConnectionPool(urls[0], min_size=1, max_size=4, open=False, timeout=30) as api,
            AsyncConnectionPool(urls[1], min_size=1, max_size=4, open=False, timeout=30) as wk,
        ):
            await scenario(api, wk, t)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


def grant(ops_url: str, business_id: UUID) -> None:
    with psycopg.connect(ops_url, autocommit=True) as conn:
        conn.execute("select adaura.grant_test_entitlement(%s, 'sandbox_starter', %s, 1, %s)",
                     (business_id, CREDITS, "P2.3 planning cloud test"))


async def member_of(pool: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with pool.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


async def campaign_for(api: AsyncConnectionPool, ops_url: str, owner: Member) -> UUID:
    grant(ops_url, owner.business_id)
    brand = PostgresBrandStore(api)
    current = await brand.get(owner)
    await brand.save(owner, plan_save(current, BRAND, "finish", current.revision, None,
                                      owner.role), current.revision)
    return (await PostgresCampaignStore(api).create(owner, INPUTS)).id


async def credits(api: AsyncConnectionPool, member: Member) -> int:
    usage = await PostgresEntitlementStore(api).usage(member)
    return usage.monthly_credits + usage.top_up_credits


async def stage(api: AsyncConnectionPool, member: Member, campaign_id: UUID) -> str:
    found = await PostgresCampaignStore(api).get(member, campaign_id)
    assert found is not None
    return found.stage


class Worker:
    """One worker process: its own checkpoint pool and graph."""

    def __init__(self, worker_pool: AsyncConnectionPool, url: str, planner: object) -> None:
        self.checkpoints = checkpoint_pool(url)
        self.runtime = PlanningRuntime(worker_pool, Lineup(planner),  # type: ignore[type-var]
                                       PostgresBrandContextReader(worker_pool),
                                       postgres_checkpointer(self.checkpoints),
                                       meter=PostgresUsageMeter(worker_pool))

    async def __aenter__(self) -> PlanningRuntime:
        await self.checkpoints.open()
        return self.runtime

    async def __aexit__(self, *exc: object) -> None:
        await self.checkpoints.close()


def test_g1_cycle_charges_per_plan_and_survives_a_restart(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool, t: Tenants) -> None:
        owner, editor, viewer = [await member_of(api, t, "a", p) for p in ("u1", "u2", "u3")]
        owner_b, viewer_b = await member_of(api, t, "b", "u4"), await member_of(api, t, "b", "u1")
        campaign = await campaign_for(api, urls[2], owner)
        plans = PostgresPlanStore(api)
        start = await credits(api, owner)
        assert start >= CREDITS

        first = await plans.start(editor, campaign, PlanRequest(budget_minor=90_000))
        assert await stage(api, owner, campaign) == "planning"
        assert await credits(api, owner) == start - 1  # held
        with pytest.raises(PlanRefused, match="plan_in_progress"):
            await plans.start(editor, campaign, PlanRequest())
        with pytest.raises(PlanRefused, match="not_found"):
            await plans.start(owner_b, campaign, PlanRequest())

        async with Worker(wk, urls[1], FixturePlanner()) as worker:
            assert await worker.advance(owner.business_id, first) == "succeeded"
            # A redelivered message for a finished job does nothing.
            assert await worker.advance(owner.business_id, first) == "duplicate"
        assert await stage(api, owner, campaign) == "plan_review"
        assert await credits(api, owner) == start - 1  # charged once
        # The planner call was metered once (D37); business B cannot see the row.
        metered = ("select capability, outcome, provider, model, attempt, operation_key"
                   " from adaura.ai_usage where job_id = %s")
        async with tenant_transaction(api, owner) as conn:
            rows = await (await conn.execute(metered, (first,))).fetchall()
        assert rows == [("plan", "ok", "fixture", "fixture-planner-v1", 1,
                         f"plan.generate:{first}")]
        async with tenant_transaction(api, owner_b) as conn:
            assert await (await conn.execute(metered, (first,))).fetchall() == []
        [v1] = await plans.versions(owner, campaign) or []
        # FR-092: the list shows the plan's own dates and spend from now on.
        [row] = (await PostgresCampaignStore(api).list(viewer, None, None, 50)).campaigns
        assert row.planned is not None and row.planned.source == "plan"
        assert (row.planned.starts_on, row.planned.ends_on, row.planned.total_minor) == (
            v1.brief.starts_on, v1.brief.ends_on, v1.brief.total_minor)
        assert (v1.version, v1.source, v1.model) == (1, "generated", "fixture-planner-v1")
        assert v1.brief.budget.amount_minor == 90_000 and v1.job_id == first

        # Decisions are checked in the database: role, fingerprint, latest version.
        with pytest.raises(PlanRefused, match="forbidden"):
            await plans.decide(viewer, campaign, "g1", 1, v1.fingerprint, "approved", None)
        with pytest.raises(PlanRefused, match="stale_version"):
            await plans.decide(editor, campaign, "g1", 1, "0" * 64, "approved", None)
        v2 = await plans.edit(editor, campaign, 1, {"tone": "Bold and bright"})
        assert (v2.version, v2.source, v2.created_by) == (2, "edited", editor.user_id)
        with pytest.raises(PlanRefused, match="stale_version"):
            await plans.decide(owner, campaign, "g1", 1, v1.fingerprint, "approved", None)
        with pytest.raises(PlanRefused, match="stale_version"):
            await plans.edit(editor, campaign, 1, {"tone": "Calm"})

        rejected = await plans.decide(owner, campaign, "g1", 2, v2.fingerprint, "rejected",
                                      "Start a week later.")
        assert rejected.stage == "planning" and rejected.approval.role_at_decision == "owner"
        assert await credits(api, owner) == start - 2

        # A fresh worker with its own checkpoint pool continues the same thread.
        async with Worker(wk, urls[1], FixturePlanner()) as restarted:
            assert await restarted.advance(owner.business_id, rejected.job_id) == "succeeded"
            v3 = (await plans.versions(owner, campaign) or [])[0]
            assert (v3.version, v3.job_id) == (3, rejected.job_id)
            assert v3.input_refs["approval_id"] == str(rejected.approval.id)
            assert await credits(api, owner) == start - 2

            approved = await plans.decide(editor, campaign, "g1", 3, v3.fingerprint,
                                          "approved", None)
            assert approved.stage == "creative_input" and approved.approval.standing
            assert await restarted.advance(owner.business_id, approved.job_id) == "succeeded"
        assert await credits(api, owner) == start - 2  # approvals are free
        with pytest.raises(PlanRefused, match="stale_version"):
            await plans.decide(owner, campaign, "g1", 3, v3.fingerprint, "approved", None)
        async with tenant_transaction(api, owner) as conn:
            cursor = await conn.execute(
                "select status::text from adaura.workflow_runs where subject_id = %s",
                (campaign,))
            assert [r[0] for r in await cursor.fetchall()] == ["completed"]

        # Another business sees nothing.
        assert await plans.versions(owner_b, campaign) is None
        assert await plans.approvals(viewer_b, campaign) == []

        # FR-095: a material edit sends the campaign back to the brief and withdraws G1.
        store = PostgresCampaignStore(api)
        current = await store.get(editor, campaign)
        assert current is not None
        await store.update(editor, campaign, plan_edit(current, {"product_name": "Silk shawl"},
                                                       current.revision, editor.role),
                           current.revision)
        assert await stage(api, owner, campaign) == "brief"
        assert not any(a.standing for a in await plans.approvals(owner, campaign))

    run(urls, scenario, tenants)


def test_a_failed_draft_releases_its_credit_and_returns_to_the_brief(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        campaign = await campaign_for(api, urls[2], owner)
        plans = PostgresPlanStore(api)
        start = await credits(api, owner)
        job = await plans.start(owner, campaign, PlanRequest())
        async with Worker(wk, urls[1], UnavailablePlanner()) as worker:
            assert await worker.advance(owner.business_id, job) == "failed"
        assert await stage(api, owner, campaign) == "brief"
        assert await credits(api, owner) == start
        assert await plans.versions(owner, campaign) == []
        # The failed job is over, so asking again is allowed.
        await plans.start(owner, campaign, PlanRequest())

    run(urls, scenario, tenants)


def test_runtime_roles_keep_to_their_grants(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        campaign = await campaign_for(api, urls[2], owner)
        # The API role cannot reach LangGraph checkpoints.
        async with api.connection() as conn:
            with pytest.raises(pg_errors.InsufficientPrivilege):
                await conn.execute("select count(*) from adaura_checkpoint.checkpoints")
        # The API cannot write a generated plan or name a model; the worker cannot decide.
        async with tenant_transaction(api, owner) as conn:
            with pytest.raises(pg_errors.InsufficientPrivilege):
                await conn.execute(
                    "insert into adaura.plan_versions (business_id, campaign_id, source, brief,"
                    " starts_on, ends_on, budget_minor, budget_kind, currency, fingerprint,"
                    " model) values (%s, %s, 'edited', '{}', current_date + 1,"
                    " current_date + 2, 1, 'lifetime', 'PKR', repeat('a', 64), 'x')",
                    (owner.business_id, campaign))
        async with wk.connection() as conn, conn.transaction():
            await conn.execute("select set_config('adaura.business_id', %s, true)",
                               (str(owner.business_id),))
            with pytest.raises(pg_errors.InsufficientPrivilege):
                await conn.execute(
                    "insert into adaura.approvals (business_id, campaign_id, gate, target_id,"
                    " target_version, fingerprint, decision) values (%s, %s, 'g1', %s, 1,"
                    " repeat('a', 64), 'approved')",
                    (owner.business_id, campaign, campaign))

    run(urls, scenario, tenants)


def test_a_deleted_campaign_that_used_credits_still_counts_against_the_plan(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    """D66: using a campaign, deleting it and starting again does not pass the plan's limit."""

    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        campaign = await campaign_for(api, urls[2], owner)
        plans, store = PostgresPlanStore(api), PostgresCampaignStore(api)
        plan = PostgresEntitlementStore(api)
        start = await credits(api, owner)
        job = await plans.start(owner, campaign, PlanRequest())
        working = await store.deletion(owner, campaign)
        assert working is not None and working.blocked_by == "work_in_progress"
        with pytest.raises(CampaignRefused, match="work_in_progress"):
            await store.delete(owner, campaign, working.revision)

        async with Worker(wk, urls[1], FixturePlanner()) as worker:
            assert await worker.advance(owner.business_id, job) == "succeeded"
        asked = await store.deletion(owner, campaign)
        assert asked is not None and asked.blocked_by is None
        assert asked.counts_until is not None and asked.counts_until > datetime.now(UTC)
        counts_until = await store.delete(owner, campaign, asked.revision)
        assert counts_until is not None

        assert await store.get(owner, campaign) is None
        assert await plans.versions(owner, campaign) is None
        with pytest.raises(PlanRefused, match="not_found"):
            await plans.start(owner, campaign, PlanRequest())
        assert (await plan.usage(owner)).campaign_slots_used == 1
        assert await credits(api, owner) == start - 1  # used credits are not returned

    run(urls, scenario, tenants)
