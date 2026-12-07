"""Creative generation on the Supabase Cloud test project as the real runtime roles (P3.3,
FR-041, FR-043 to FR-061; D33, D34, D36, D39, D40).

The stores run as ``adaura_api``; the set worker, its LangGraph checkpoints, usage rows and
clean-up ticks run as ``adaura_worker`` against real Supabase Storage. The image model and the
copy writer are the fixtures, so this is ``cloud`` evidence for our logic and not evidence of
any provider's behavior. Needs the ``creative_generation`` migration, the storage settings and
``ADAURA_TEST_OPS_DATABASE_URL``. Every file a test stores is deleted again. Never ``postgres``.
"""

import asyncio
import os
import subprocess
import sys
import time
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from psycopg_pool import AsyncConnectionPool
from redis import Redis

from adaura.adapters.ai.copy import FixtureCopyWriter
from adaura.adapters.ai.image import (
    FIXTURE_MODEL,
    FixtureImageModel,
    ImageModelError,
    ImageRequest,
    ImageResult,
)
from adaura.adapters.ai.planner import FixturePlanner
from adaura.adapters.ai_usage import PostgresUsageMeter
from adaura.adapters.assets import PostgresAssetStore
from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.brand_context import PostgresBrandContextReader
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.checkpointer import checkpoint_pool, postgres_checkpointer
from adaura.adapters.generations import (
    GenerationRefused,
    PostgresGenerationStore,
    SetDetail,
    purge_history,
)
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.models import orphaned_generations
from adaura.adapters.planning import PostgresPlanStore
from adaura.adapters.quotes import PaidRefused, SetGate
from adaura.adapters.storage import SupabaseStorage
from adaura.adapters.tenancy import Member, business_transaction, tenant_transaction
from adaura.domain.brand.rules import plan_save
from adaura.domain.campaigns.campaigns import CampaignInputs, Objective, PresentationMode
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, JobStatus
from adaura.domain.creative.assets import AssetKind, Rendition
from adaura.domain.creative.format_rules import Copy, check_copy
from adaura.domain.creative.generation import (
    ItemKind,
    ItemStatus,
    SetStatus,
    check_request,
    copy_key,
    hamming,
    seed_of,
    visual_key,
)
from adaura.domain.planning.plans import PlanRequest
from adaura.settings import WorkerSettings
from adaura.workers.creative import reconcile_reservations
from adaura.workers.generation import SET_POLICY, SET_TASK, GenerationRuntime
from adaura.workers.planning import PlanningRuntime
from adaura.workers.runtime import TaskContext, run_durable
from tests.fixtures.tenants import Tenants
from tests.integration.test_models_cloud import (  # noqa: F401 -- urls and tenants are fixtures
    BRAND,
    OPEN,
    as_member,
    as_worker,
    balance,
    grant,
    member_of,
    ready_upload,
    run,
    tenants,
    urls,
    usage,
)

pytestmark = pytest.mark.integration
GATE = SetGate(OPEN, True)
VISUAL = 2  # the sandbox rate of one delivered visual; the copy set is included


class Checkpoints:
    """One worker process: its own checkpoint pool and graph."""

    def __init__(self, worker: AsyncConnectionPool, url: str, storage: SupabaseStorage,
                 image_model: Any = None, copy_writer: Any = None) -> None:
        self.pool = checkpoint_pool(url)
        self.runtime = GenerationRuntime(
            worker, image_model or FixtureImageModel(), copy_writer or FixtureCopyWriter(),
            storage, ImageChecker(1), OPEN, PostgresUsageMeter(worker),
            postgres_checkpointer(self.pool))

    async def __aenter__(self) -> GenerationRuntime:
        await self.pool.open()
        return self.runtime

    async def __aexit__(self, *exc: object) -> None:
        await self.pool.close()


class Busy(FixtureImageModel):
    """The model is rate-limited for some slots of one job, as long as ``down`` is set."""

    def __init__(self, job_id: UUID, slots: tuple[int, ...]) -> None:
        super().__init__()
        self.seeds = {seed_of(job_id, slot, attempt) for slot in slots for attempt in (1, 2)}
        self.down = True
        self.asked = 0

    async def generate(self, request: ImageRequest) -> ImageResult:
        self.asked += 1
        if self.down and request.seed in self.seeds:
            raise ImageModelError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
        return await super().generate(request)


async def approved_campaign(api: AsyncConnectionPool, wk: AsyncConnectionPool, url: str,
                            owner: Member,
                            mode: PresentationMode = PresentationMode.PRODUCT_ONLY) -> UUID:
    """A campaign whose plan a member approved (G1): one credit for the plan."""
    brand = PostgresBrandStore(api)
    current = await brand.get(owner)
    await brand.save(owner, plan_save(current, BRAND, "finish", current.revision, None,
                                      owner.role), current.revision)
    inputs = CampaignInputs("Winter launch", Objective.SALES, "Wool shawl",
                            "Hand-woven, with a border.", mode)
    campaign = (await PostgresCampaignStore(api).create(owner, inputs)).id
    plans = PostgresPlanStore(api)
    job = await plans.start(owner, campaign, PlanRequest(budget_minor=90_000))
    checkpoints = checkpoint_pool(url)
    await checkpoints.open()
    try:
        planning = PlanningRuntime(wk, FixturePlanner(), PostgresBrandContextReader(wk),
                                   postgres_checkpointer(checkpoints),
                                   meter=PostgresUsageMeter(wk))
        assert await planning.advance(owner.business_id, job) == "succeeded"
        [plan] = await plans.versions(owner, campaign) or []
        approved = await plans.decide(owner, campaign, "g1", plan.version, plan.fingerprint,
                                      "approved", None)
        assert await planning.advance(owner.business_id, approved.job_id) == "succeeded"
    finally:
        await checkpoints.close()
    return campaign


async def revision(api: AsyncConnectionPool, member: Member, campaign: UUID) -> int:
    found = await PostgresCampaignStore(api).get(member, campaign)
    assert found is not None
    return found.revision


async def stage(api: AsyncConnectionPool, member: Member, campaign: UUID) -> str:
    found = await PostgresCampaignStore(api).get(member, campaign)
    assert found is not None
    return found.stage


async def detail(sets: PostgresGenerationStore, member: Member, campaign: UUID,
                 set_id: UUID) -> SetDetail:
    found = await sets.get(member, campaign, set_id)
    assert found is not None
    return found


def statuses(found: SetDetail, kind: ItemKind = ItemKind.VISUAL) -> list[str]:
    return [i.status.value for i in found.items if i.kind is kind]


async def holds(wk: AsyncConnectionPool, business: UUID, job_id: UUID) -> list[tuple[Any, ...]]:
    async with business_transaction(wk, business) as conn:
        cursor = await conn.execute(
            "select operation_key, status from adaura.credit_reservations where job_id = %s"
            " order by operation_key", (job_id,))
        return list(await cursor.fetchall())


def test_a_product_only_set_is_delivered_charged_once_and_closed_to_shortcuts(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor, viewer = [await member_of(api, t, "a", p) for p in ("u1", "u2", "u3")]
        owner_b = await member_of(api, t, "b", "u4")
        business = owner.business_id
        grant(urls[2], business, 12)
        campaign = await approved_campaign(api, wk, urls[1], owner)
        assets, sets = PostgresAssetStore(api, storage), PostgresGenerationStore(api)
        wanted = check_request(4, ["warm", "bold"], None)

        # Nothing can be generated without a product picture.
        with pytest.raises(GenerationRefused, match="inputs_missing"):
            await sets.request(editor, campaign, wanted, await revision(api, owner, campaign),
                               GATE)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        await assets.save_creative_input(owner, campaign, [product], product, 0)

        # The price before the click, for any member, holding nothing.
        quote = await sets.quote(viewer, campaign, 4)
        assert quote is not None
        assert (quote.credits, quote.available, quote.max_affordable_target) == (8, 11, 5)
        assert await sets.quote(owner_b, campaign, 4) is None
        current = await revision(api, owner, campaign)
        # Roles are checked at the route (the endpoint matrix); tenancy is checked here too.
        with pytest.raises(GenerationRefused, match="not_found"):
            await sets.request(owner_b, campaign, wanted, current, GATE)
        with pytest.raises(GenerationRefused, match="stale_revision"):
            await sets.request(editor, campaign, wanted, current + 3, GATE)
        with pytest.raises(PaidRefused) as changed:
            await sets.request(editor, campaign, wanted, current, SetGate(OPEN, True, "old"))
        assert changed.value.code == "quote_changed"
        assert await balance(wk, business) == 11

        requested, job_id = await sets.request(
            editor, campaign, wanted, current, SetGate(OPEN, True, quote.token))
        set_id = requested.set.id
        assert requested.set.status is SetStatus.RUNNING and requested.set.job_id == job_id
        assert statuses(requested) == ["pending"] * 4
        assert await stage(api, owner, campaign) == "generating"
        assert await balance(wk, business) == 3  # one hold per slot
        assert await holds(wk, business, job_id) == [
            (visual_key(job_id, slot), "held") for slot in (1, 2, 3, 4)]
        with pytest.raises(GenerationRefused, match="generation_in_progress"):
            await sets.request(owner, campaign, wanted,
                               await revision(api, owner, campaign), GATE)

        # While it runs the API role can deliver nothing, and nobody can rewrite a version.
        slot_one = requested.items[0]
        for statement, values in (
            ("insert into adaura.creative_versions (business_id, item_id, number, origin,"
             " operation_key, job_id) values (%s, %s, 1, 'generated', 'x', %s)",
             (business, slot_one.id, job_id)),
            ("update adaura.creative_items set status = 'ready' where id = %s", (slot_one.id,)),
            ("update adaura.generation_sets set status = 'complete' where id = %s", (set_id,)),
            ("insert into adaura.format_checks (business_id, version_id, profile, outcome)"
             " values (%s, %s, 'facebook_feed.v1', 'passed')", (business, uuid4())),
            ("delete from adaura.generation_sets", ()),
            ("delete from adaura.creative_items", ()),
            ("select adaura.purge_ended_threads(10)", ()),
            ("select adaura.purge_progress_events(10)", ()),
            ("select * from adaura_checkpoint.checkpoints limit 1", ()),
        ):
            assert await as_member(api, owner, statement, *values) == "42501", statement

        async with Checkpoints(wk, urls[1], storage) as worker:
            assert await worker.generate_set(business, job_id, set_id) == "succeeded"
            assert await worker.generate_set(business, job_id, set_id) == "duplicate"

        done = await detail(sets, viewer, campaign, set_id)
        assert done.set.status is SetStatus.COMPLETE and done.current and done.missing.nothing
        assert statuses(done) == ["ready"] * 4
        assert statuses(done, ItemKind.COPY) == ["ready"] * 3
        assert await stage(api, owner, campaign) == "content_review"
        assert await balance(wk, business) == 3  # 4 visuals at 2, charged once
        assert await holds(wk, business, job_id) == [
            (visual_key(job_id, slot), "settled") for slot in (1, 2, 3, 4)]
        job = await PostgresJobStore(api).get(owner, job_id)
        assert job is not None and job.status is JobStatus.SUCCEEDED and job.attempt == 1
        assert job.user_message == "4 of 4 visuals and 3 text variants are ready."

        hashes: list[str] = []
        for item in done.items:
            assert item.current_version_id is not None
            version = done.versions[item.current_version_id]
            assert version.job_id == job_id and version.number == 1
            if item.kind is ItemKind.COPY:
                assert version.operation_key == copy_key(job_id, item.slot)
                copy = Copy.from_document(version.copy or {})
                assert check_copy(copy, Objective.SALES) == []
                assert copy.language == "roman_urdu" and copy.tone in ("warm", "bold")
                continue
            assert version.operation_key == visual_key(job_id, item.slot)
            assert (version.width, version.height, version.aspect) == (1080, 1350, "4:5")
            assert version.check_outcome in ("passed", "repaired") and version.phash
            assert (version.model, version.asset_id is not None) == (FIXTURE_MODEL, True)
            hashes.append(version.phash)
            assert version.asset_id is not None
            link = await assets.view(viewer, version.asset_id, Rendition.PREVIEW)
            assert f"/g/{version.asset_id}/" in link.url
            assert await assets.get(owner_b, version.asset_id) is None
        async with httpx.AsyncClient(timeout=30) as client:
            assert (await client.get(link.url)).status_code == 200
        assert all(hamming(a, b) >= 10 for i, a in enumerate(hashes) for b in hashes[i + 1:])
        rows = await usage(wk, business, job_id)
        assert sorted(r[0] for r in rows) == ["copy", "image", "image", "image", "image"]
        assert {r[1] for r in rows} == {"ok"} and {r[3] for r in rows} == {"fixture"}

        # History is append-only for both roles, and the worker cannot move a finished set.
        version_id = done.items[0].current_version_id
        for role_check in (
            await as_member(api, owner, "update adaura.creative_versions set phash = 'x'"
                            " where id = %s", version_id),
            await as_member(api, owner, "delete from adaura.creative_versions"),
            await as_worker(wk, business, "update adaura.creative_versions set phash = 'x'"
                            " where id = %s", version_id),
            await as_worker(wk, business, "delete from adaura.creative_versions"),
            await as_worker(wk, business, "delete from adaura.creative_items"),
        ):
            assert role_check == "42501"

        # A free overlay: a new version of the same slot, drawn by our worker, no charge.
        first = done.items[0]
        shown = done.versions[first.current_version_id]  # type: ignore[index]
        with pytest.raises(GenerationRefused, match="stale_version"):
            await sets.add_overlay(editor, campaign, set_id, first.id, "discount", 30, None, 7)
        with pytest.raises(GenerationRefused, match="not_found"):
            await sets.add_overlay(owner_b, campaign, set_id, first.id, "discount", 30, None, 1)
        overlay_job = await sets.add_overlay(editor, campaign, set_id, first.id, "discount",
                                             30, None, shown.number)
        async with Checkpoints(wk, urls[1], storage) as worker:
            assert await worker.render_overlay(business, overlay_job) == "succeeded"
            assert await worker.render_overlay(business, overlay_job) == "duplicate"
        after = await detail(sets, owner, campaign, set_id)
        drawn = after.versions[after.items[0].current_version_id]  # type: ignore[index]
        assert (drawn.number, drawn.origin, drawn.parent_version_id) == (2, "overlay", shown.id)
        assert [o.text for o in drawn.overlays] == ["30% OFF"]
        assert drawn.asset_id != shown.asset_id and await balance(wk, business) == 3

        # Business B sees none of it, through the store or in the tables.
        assert await sets.recent(owner_b, campaign) is None
        assert await sets.get(owner_b, campaign, set_id) is None
        for table in ("generation_sets", "creative_items", "creative_versions",
                      "format_checks"):
            count = f"select count(*) from adaura.{table}"  # noqa: S608 -- constant names
            async with tenant_transaction(api, owner_b) as conn:
                assert await (await conn.execute(count)).fetchone() == (0,)
            async with business_transaction(wk, owner_b.business_id) as conn:
                assert await (await conn.execute(count)).fetchone() == (0,)

        # Changing the product picture makes the set stale: nothing more can be done with it.
        second = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 200)
        current_input = await assets.creative_input(owner, campaign)
        await assets.save_creative_input(owner, campaign, [product, second], second,
                                         current_input.revision)
        stale = await detail(sets, owner, campaign, set_id)
        assert not stale.current and stale.retry_quote is None
        assert await stage(api, owner, campaign) == "creative_input"
        with pytest.raises(GenerationRefused, match="set_stale"):
            await sets.add_overlay(editor, campaign, set_id, first.id, "cta", None, None, 2)

        # Retention ticks run as the worker and leave a fresh run alone.
        purged = await purge_history(wk)
        assert set(purged) == {"threads", "events"}
        async with business_transaction(wk, business) as conn:
            cursor = await conn.execute(
                "select count(*) from adaura.progress_events where job_id = %s", (job_id,))
            kept = await cursor.fetchone()
        assert kept is not None and 0 < kept[0] <= 12

    run(urls, scenario, tenants)


@pytest.mark.parametrize("target", [3, 5])
def test_a_worker_that_stops_after_two_slots_is_resumed_with_one_settlement(
    urls: tuple[str, str, str], tenants: Tenants, target: int  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 1 + VISUAL * target)
        campaign = await approved_campaign(api, wk, urls[1], owner)
        assets, sets = PostgresAssetStore(api, storage), PostgresGenerationStore(api)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        await assets.save_creative_input(owner, campaign, [product], product, 0)
        requested, job_id = await sets.request(
            owner, campaign, check_request(target, ["elegant"], "A garden at noon"),
            await revision(api, owner, campaign), GATE)
        set_id = requested.set.id
        assert await balance(wk, business) == 0

        # The first process delivers slots 1 and 2 and the text; the rest meet an outage.
        late = tuple(range(3, target + 1))
        model = Busy(job_id, late)
        async with Checkpoints(wk, urls[1], storage, model) as first:
            assert await first.generate_set(business, job_id, set_id) == "retrying"
        async with business_transaction(wk, business) as conn:
            cursor = await conn.execute(
                "select status::text, last_error_code from adaura.jobs where id = %s",
                (job_id,))
            assert await cursor.fetchone() == ("retrying", "model_rate_limited")
        half = await detail(sets, owner, campaign, set_id)
        assert half.set.status is SetStatus.RUNNING
        assert statuses(half) == ["ready", "ready"] + ["pending"] * len(late)
        assert statuses(half, ItemKind.COPY) == ["ready"] * 3
        assert await balance(wk, business) == 0  # two charged, the rest still held
        assert [status for _, status in await holds(wk, business, job_id)] == (
            ["settled"] * 2 + ["held"] * len(late))
        kept = [i.current_version_id for i in half.items if i.status is ItemStatus.READY]
        assert await stage(api, owner, campaign) == "generating"

        # A fresh process with its own pools continues the same thread: only the slots that
        # did not finish run, and nothing is charged twice.
        model.down, model.asked = False, 0
        async with Checkpoints(wk, urls[1], storage, model) as second:
            assert await second.generate_set(business, job_id, set_id) == "succeeded"
        assert model.asked == len(late)
        done = await detail(sets, owner, campaign, set_id)
        assert done.set.status is SetStatus.COMPLETE and statuses(done) == ["ready"] * target
        assert [i.current_version_id for i in done.items
                if i.current_version_id in kept] == kept
        assert await balance(wk, business) == 0
        assert {status for _, status in await holds(wk, business, job_id)} == {"settled"}
        job = await PostgresJobStore(api).get(owner, job_id)
        assert job is not None and job.status is JobStatus.SUCCEEDED and job.attempt == 2
        rows = await usage(wk, business, job_id)
        assert sorted((r[0], r[1]) for r in rows) == sorted(
            [("copy", "ok")] + [("image", "ok")] * target
            + [("image", "rate_limited")] * len(late))
        async with tenant_transaction(api, owner) as conn:
            cursor = await conn.execute(
                "select status::text from adaura.workflow_runs where subject_id = %s",
                (set_id,))
            assert [r[0] for r in await cursor.fetchall()] == ["completed"]
        assert await stage(api, owner, campaign) == "content_review"

    run(urls, scenario, tenants)


def test_a_partial_set_charges_what_it_delivered_and_retry_missing_costs_the_rest(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 9)
        campaign = await approved_campaign(api, wk, urls[1], owner)
        assets, sets = PostgresAssetStore(api, storage), PostgresGenerationStore(api)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        await assets.save_creative_input(owner, campaign, [product], product, 0)
        requested, job_id = await sets.request(
            owner, campaign, check_request(4, ["warm"], None),
            await revision(api, owner, campaign), GATE)
        set_id = requested.set.id

        class Refusing(FixtureImageModel):
            async def generate(self, request: ImageRequest) -> ImageResult:
                if request.seed in {seed_of(job_id, s, a) for s in (3, 4) for a in (1, 2)}:
                    raise ImageModelError(FailureClass.INVALID_INPUT, "model_refused", "no")
                return await super().generate(request)

        async with Checkpoints(wk, urls[1], storage, Refusing()) as worker:
            assert await worker.generate_set(business, job_id, set_id) == "succeeded"
        partial = await detail(sets, owner, campaign, set_id)
        assert partial.set.status is SetStatus.PARTIAL
        assert statuses(partial) == ["ready", "ready", "failed", "failed"]
        assert {i.failure_code for i in partial.missing.visuals} == {"model_refused"}
        assert await balance(wk, business) == 4  # 2 delivered at 2; the rest came back
        assert await stage(api, owner, campaign) == "content_review"  # reviewable as it is
        assert partial.retry_quote is not None and partial.retry_quote.credits == 4
        assert sorted(r[1] for r in await usage(wk, business, job_id)) == (
            ["ok"] * 3 + ["refused"] * 4)

        with pytest.raises(GenerationRefused, match="stale_revision"):
            await sets.retry_missing(owner, campaign, set_id, partial.set.revision + 1, GATE)
        reopened, retry_job = await sets.retry_missing(owner, campaign, set_id,
                                                       partial.set.revision, GATE)
        assert reopened.set.status is SetStatus.RUNNING and reopened.set.job_id == retry_job
        assert await balance(wk, business) == 0
        async with Checkpoints(wk, urls[1], storage) as worker:
            # The first job's message arriving again finds a set that is no longer its own.
            assert await worker.generate_set(business, job_id, set_id) == "duplicate"
            assert await worker.generate_set(business, retry_job, set_id) == "succeeded"
        done = await detail(sets, owner, campaign, set_id)
        assert done.set.status is SetStatus.COMPLETE and statuses(done) == ["ready"] * 4
        kept = [partial.items[n].current_version_id for n in (0, 1)]
        assert [done.items[n].current_version_id for n in (0, 1)] == kept
        third = done.versions[done.items[2].current_version_id]  # type: ignore[index]
        assert third.operation_key == visual_key(retry_job, 3)
        # A recovered set costs what a first-time success would have.
        assert await balance(wk, business) == 0
        with pytest.raises(GenerationRefused, match="nothing_missing"):
            await sets.retry_missing(owner, campaign, set_id, done.set.revision, GATE)

    run(urls, scenario, tenants)


def test_a_set_whose_job_died_is_closed_by_the_reconciler(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 7)
        campaign = await approved_campaign(api, wk, urls[1], owner)
        assets, sets = PostgresAssetStore(api, storage), PostgresGenerationStore(api)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        await assets.save_creative_input(owner, campaign, [product], product, 0)
        requested, job_id = await sets.request(
            owner, campaign, check_request(3, ["bold"], None),
            await revision(api, owner, campaign), GATE)
        set_id = requested.set.id
        assert await balance(wk, business) == 0

        # While the job is only queued the sweep does not see the set.
        assert set_id not in {o.subject_id for o in await orphaned_generations(wk, 500)}

        async def dies(ctx: TaskContext) -> None:
            raise JobFailure(FailureClass.INVALID_INPUT, "worker_died", "The worker stopped.")

        assert await run_durable(wk, business, job_id, SET_TASK, SET_POLICY, dies) == "failed"
        assert set_id in {o.subject_id for o in await orphaned_generations(wk, 500)}
        await reconcile_reservations(wk)
        closed = await detail(sets, owner, campaign, set_id)
        assert closed.set.status is SetStatus.FAILED
        assert statuses(closed) == ["failed"] * 3
        assert await balance(wk, business) == 6 and await stage(
            api, owner, campaign) == "creative_input"
        assert {status for _, status in await holds(wk, business, job_id)} == {"released"}
        assert set_id not in {o.subject_id for o in await orphaned_generations(wk, 500)}
        # The member can simply ask again.
        again, _ = await sets.request(owner, campaign, check_request(3, ["bold"], None),
                                      await revision(api, owner, campaign), GATE)
        assert again.set.id != set_id and await balance(wk, business) == 0

    run(urls, scenario, tenants)


def test_the_queue_delivers_a_set_to_the_interactive_worker(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """The whole path with real processes on the fixture models: the API commits the job with
    its outbox row and holds, the scheduler relays it to Redis, and the interactive worker
    generates, stores and charges."""
    prefix = f"adaura-test-{uuid4()}"
    env = {**os.environ, "ADAURA_QUEUE_PREFIX": prefix, "ADAURA_AI_PROVIDER": "fixture",
           "ADAURA_IMAGE_PROVIDER": "fixture", "ADAURA_TEXT_PROVIDER": "fixture"}

    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 9)
        campaign = await approved_campaign(api, wk, urls[1], owner)
        assets, sets = PostgresAssetStore(api, storage), PostgresGenerationStore(api)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        await assets.save_creative_input(owner, campaign, [product], product, 0)
        jobs = PostgresJobStore(api)

        async def finished(job_id: UUID) -> None:
            deadline = time.monotonic() + 240
            job = None
            while time.monotonic() < deadline:
                job = await jobs.get(owner, job_id)
                if job is not None and job.status in (JobStatus.SUCCEEDED, JobStatus.FAILED):
                    break
                await asyncio.sleep(1)
            assert job is not None and job.status is JobStatus.SUCCEEDED, job
            assert job.attempt == 1

        requested, job_id = await sets.request(
            owner, campaign, check_request(4, ["warm", "bold"], None),
            await revision(api, owner, campaign), GATE)
        await finished(job_id)
        done = await detail(sets, owner, campaign, requested.set.id)
        assert done.set.status is SetStatus.COMPLETE
        assert statuses(done) == ["ready"] * 4 and done.copy_ready == 3
        assert await balance(wk, business) == 0
        first = done.items[0]
        overlay_job = await sets.add_overlay(owner, campaign, requested.set.id, first.id,
                                             "limited_offer", None, None, 1)
        await finished(overlay_job)
        after = await detail(sets, owner, campaign, requested.set.id)
        drawn = after.versions[after.items[0].current_version_id]  # type: ignore[index]
        assert (drawn.number, drawn.origin) == (2, "overlay")
        assert await balance(wk, business) == 0

    processes = [
        subprocess.Popen([sys.executable, "-m", "adaura.workers.run", "interactive"], env=env),
        subprocess.Popen([sys.executable, "-m", "adaura.workers.scheduler"], env=env),
    ]
    try:
        run(urls, scenario, tenants)
    finally:
        for process in processes:
            process.terminate()
        for process in processes:
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
        with Redis.from_url(WorkerSettings().redis_url.get_secret_value()) as redis:
            for key in redis.scan_iter(f"{prefix}:*"):
                redis.delete(key)
