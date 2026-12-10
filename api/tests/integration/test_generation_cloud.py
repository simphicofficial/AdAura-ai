"""Creative generation on the Supabase Cloud test project as the real runtime roles (P3.3,
FR-041, FR-043 to FR-061; D33, D34, D36, D39, D40).

The stores run as ``adaura_api``; the set worker, its LangGraph checkpoints, usage rows and
clean-up ticks run as ``adaura_worker`` against real Supabase Storage. The image model and the
copy writer are the fixtures, so this is ``cloud`` evidence for our logic and not evidence of
any provider's behavior. Needs the ``creative_generation`` migration, the storage settings and
``ADAURA_TEST_OPS_DATABASE_URL``. Every file a test stores is deleted again. Never ``postgres``.
``ADAURA_RUN_SLOW_CLOUD_TESTS=1`` waits out the real five-minute job lease in the kill test,
whose first worker is the process in ``stuck_set_worker.py``.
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
    InputImage,
)
from adaura.adapters.ai.planner import FixturePlanner
from adaura.adapters.ai_usage import PostgresUsageMeter
from adaura.adapters.assets import PostgresAssetStore
from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.brand_context import PostgresBrandContextReader
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.checkpointer import checkpoint_pool, postgres_checkpointer
from adaura.adapters.fittings import PostgresFittingStore
from adaura.adapters.generations import (
    GenerationRefused,
    PostgresGenerationStore,
    SetDetail,
    purge_history,
)
from adaura.adapters.image_processing import ImageChecker, perceptual_hash
from adaura.adapters.jobs import PostgresJobStore, requeue_stalled
from adaura.adapters.models import PostgresModelStore, orphaned_generations
from adaura.adapters.planning import PostgresPlanStore
from adaura.adapters.quotes import PaidGate, PaidRefused, SetGate
from adaura.adapters.storage import SupabaseStorage
from adaura.adapters.studio import RENDER_TASK, PostgresStudioStore
from adaura.adapters.tenancy import Member, business_transaction, tenant_transaction
from adaura.domain.brand.rules import plan_save
from adaura.domain.campaigns.campaigns import CampaignInputs, Objective, PresentationMode
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, JobStatus
from adaura.domain.creative.assets import AssetKind, Rendition
from adaura.domain.creative.fitting import Decision, FittingStatus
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
from adaura.domain.creative.models import CONSENT_VERSION
from adaura.domain.creative.studio import Action, Work
from adaura.domain.planning.plans import PlanRequest
from adaura.settings import WorkerSettings
from adaura.workers.creative import reconcile_reservations
from adaura.workers.creative_calls import Calls
from adaura.workers.generation import SET_POLICY, SET_TASK, GenerationRuntime
from adaura.workers.planning import PlanningRuntime
from adaura.workers.runtime import TaskContext, run_durable
from adaura.workers.studio import StudioRuntime
from tests.fixtures.tenants import Tenants
from tests.integration.test_models_cloud import (  # noqa: F401 -- urls and tenants are fixtures
    BRAND,
    OPEN,
    as_member,
    as_worker,
    balance,
    creative,
    fitting_of,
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
FITTING = 4  # the sandbox rate of one fitting


def shared_calls(worker: AsyncConnectionPool, storage: Any) -> Calls:
    """What one worker process shares between set generation and the studio."""
    return Calls(worker, storage, ImageChecker(1), OPEN, PostgresUsageMeter(worker))


def studio_worker(worker: AsyncConnectionPool, storage: Any, image_model: Any = None,
                  edit_model: Any = None, copy_writer: Any = None) -> StudioRuntime:
    model = image_model or FixtureImageModel()
    return StudioRuntime(shared_calls(worker, storage), model, edit_model or model,
                         copy_writer or FixtureCopyWriter())


def item_gate(work: Work) -> PaidGate:
    """Both providers on, and no quoted rate to compare."""
    return PaidGate(OPEN, True, None)


class Checkpoints:
    """One worker process: its own checkpoint pool and graph."""

    def __init__(self, worker: AsyncConnectionPool, url: str, storage: SupabaseStorage,
                 image_model: Any = None, copy_writer: Any = None) -> None:
        self.pool = checkpoint_pool(url)
        self.runtime = GenerationRuntime(
            shared_calls(worker, storage), image_model or FixtureImageModel(),
            copy_writer or FixtureCopyWriter(), postgres_checkpointer(self.pool))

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
        studio, discount = PostgresStudioStore(api), {"kind": "discount", "percent": 30}

        async def overlay(member: Member, version: int, wanted: dict[str, Any]) -> UUID:
            started = await studio.start(member, campaign, set_id, first.id, Action.OVERLAY,
                                         wanted, version, item_gate)
            assert started.credits == 0 and started.dropped == ()
            return started.job_id

        with pytest.raises(GenerationRefused, match="stale_version"):
            await overlay(editor, 7, discount)
        with pytest.raises(GenerationRefused, match="not_found"):
            await overlay(owner_b, 1, discount)
        overlay_job = await overlay(editor, shown.number, discount)
        drawer = studio_worker(wk, storage)
        assert await drawer.run(business, overlay_job, RENDER_TASK) == "succeeded"
        assert await drawer.run(business, overlay_job, RENDER_TASK) == "duplicate"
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
            await overlay(editor, 2, {"kind": "cta"})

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


class Seen(FixtureImageModel):
    """Keeps the pictures every call was given."""

    def __init__(self) -> None:
        super().__init__()
        self.given: list[tuple[InputImage, ...]] = []

    async def generate(self, request: ImageRequest) -> ImageResult:
        self.given.append(request.images)
        return await super().generate(request)


def test_an_on_model_set_is_made_from_the_accepted_fitting(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """The on-model path end to end (D2): no set without an accepted fitting, the set records
    the fitting it was made from, and the worker gives the model the fitting as the main
    picture with the product photo beside it."""
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 1 + FITTING + VISUAL * 3)
        campaign = await approved_campaign(api, wk, urls[1], owner, PresentationMode.ON_MODEL)
        assets, sets = PostgresAssetStore(api, storage), PostgresGenerationStore(api)
        models, fittings = PostgresModelStore(api), PostgresFittingStore(api)
        photo = await ready_upload(assets, wk, storage, owner, AssetKind.MODEL_PHOTO)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        model = await models.upload(owner, photo, "Ayesha", CONSENT_VERSION, True)
        before = await fittings.overview(owner, campaign)
        assert before is not None
        await fittings.select_model(owner, campaign, model.id, before.inputs.revision)
        await assets.save_creative_input(owner, campaign, [product], product, 0)
        wanted = check_request(3, ["warm"], None)

        async def refused() -> str:
            with pytest.raises(GenerationRefused) as error:
                await sets.request(owner, campaign, wanted,
                                   await revision(api, owner, campaign), GATE)
            return error.value.code

        # No fitting yet, then one that nobody accepted: no set, nothing held.
        start = await balance(wk, business)
        assert start == FITTING + VISUAL * 3
        assert await refused() == "fitting_required"
        fitting, fitting_job = await fittings.request(owner, campaign, PaidGate(OPEN, True))
        assert await creative(wk, storage).generate_fitting(
            business, fitting_job, fitting.id) == "succeeded"
        made = await fitting_of(fittings, owner, campaign, fitting.id)
        assert made.status is FittingStatus.GENERATED and made.result_asset_id is not None
        assert await refused() == "fitting_required"
        assert await balance(wk, business) == start - FITTING
        accepted = await fittings.decide(owner, campaign, made.id, Decision.ACCEPTED,
                                         made.revision)
        assert accepted.status is FittingStatus.ACCEPTED

        # The set records the fitting it is made from.
        requested, job_id = await sets.request(
            owner, campaign, wanted, await revision(api, owner, campaign), GATE)
        set_id = requested.set.id
        assert requested.set.fitting_id == made.id
        assert await balance(wk, business) == 0
        model_calls = Seen()
        async with Checkpoints(wk, urls[1], storage, model_calls) as runtime:
            assert await runtime.generate_set(business, job_id, set_id) == "succeeded"
        done = await detail(sets, owner, campaign, set_id)
        assert done.set.status is SetStatus.COMPLETE and done.set.fitting_id == made.id
        assert statuses(done) == ["ready"] * 3 and done.copy_ready == 3
        assert await balance(wk, business) == 0
        assert {s for _, s in await holds(wk, business, job_id)} == {"settled"}
        assert await stage(api, owner, campaign) == "content_review"

        # Every call got the fitting as its main picture and the product photo as a reference.
        async def stored(asset_id: UUID) -> str:
            async with business_transaction(wk, business) as conn:
                cursor = await conn.execute(
                    "select clean_key from adaura.assets where id = %s", (asset_id,))
                row = await cursor.fetchone()
            assert row is not None
            return perceptual_hash(await storage.download(row[0], 20_000_000))

        worn, plain = await stored(made.result_asset_id), await stored(product)
        assert hamming(worn, plain) > 10  # the two pictures can be told apart
        assert len(model_calls.given) == 3
        for images in model_calls.given:
            assert [image.label for image in images] == ["main", "reference_1"]
            assert hamming(perceptual_hash(images[0].data), worn) <= 4
            assert hamming(perceptual_hash(images[1].data), plain) <= 4

        # Archiving the model supersedes the fitting: a new set needs a new fitting.
        current = await models.get(owner, model.id)
        assert current is not None
        await models.archive(owner, model.id, current.revision)
        after = await fitting_of(fittings, owner, campaign, made.id)
        assert after.status is FittingStatus.SUPERSEDED
        assert await refused() == "fitting_required"
        assert await balance(wk, business) == 0

    run(urls, scenario, tenants)


def test_a_worker_killed_inside_a_model_call_is_resumed_once_its_lease_ends(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """A real worker process is killed by the operating system while two model calls are in
    flight. Its job stays claimed until the lease ends: another delivery does nothing and the
    sweeps leave it alone. After the lease the scheduler queues the job again and another
    worker process finishes only what was missing.

    ``ADAURA_RUN_SLOW_CLOUD_TESTS=1`` waits out the real five-minute lease. Without it the
    test moves the end of the lease into the past, which is the only step that is not real.
    """
    prefix = f"adaura-test-{uuid4()}"
    env = {**os.environ, "ADAURA_QUEUE_PREFIX": prefix, "ADAURA_AI_PROVIDER": "fixture",
           "ADAURA_IMAGE_PROVIDER": "fixture", "ADAURA_TEXT_PROVIDER": "fixture"}
    processes: list[Any] = []

    async def claim(wk: AsyncConnectionPool, business: UUID, job_id: UUID) -> tuple[Any, ...]:
        async with business_transaction(wk, business) as conn:
            cursor = await conn.execute(
                "select status::text, attempt, lease_token, lease_expires_at > now()"
                " from adaura.jobs where id = %s", (job_id,))
            row = await cursor.fetchone()
        assert row is not None
        return tuple(row)

    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 1 + VISUAL * 4)
        campaign = await approved_campaign(api, wk, urls[1], owner)
        assets, sets = PostgresAssetStore(api, storage), PostgresGenerationStore(api)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        await assets.save_creative_input(owner, campaign, [product], product, 0)
        requested, job_id = await sets.request(
            owner, campaign, check_request(4, ["elegant"], None),
            await revision(api, owner, campaign), GATE)
        set_id = requested.set.id
        assert await balance(wk, business) == 0

        # A worker process delivers slots 1 and 2 and the text. Its calls for slots 3 and 4
        # never answer, and it is killed while both are in flight.
        child = await asyncio.to_thread(
            subprocess.Popen,
            [sys.executable, "-m", "tests.integration.stuck_set_worker", str(business),
             str(job_id), str(set_id), "3,4"],
            env=env, stdout=subprocess.PIPE, text=True)
        processes.append(child)
        for _ in range(2):
            line = await asyncio.wait_for(asyncio.to_thread(child.stdout.readline), 300)
            assert line.strip() == "stuck", line
        deadline = time.monotonic() + 300
        while True:
            half = await detail(sets, owner, campaign, set_id)
            paid = [status for _, status in await holds(wk, business, job_id)]
            if (statuses(half).count("ready") == 2 and half.copy_ready == 3
                    and paid.count("settled") == 2):
                break
            assert time.monotonic() < deadline, (statuses(half), paid)
            await asyncio.sleep(2)
        assert child.poll() is None
        child.kill()
        assert await asyncio.to_thread(child.wait, 30) != 0

        # The dead worker still holds the job: nothing was rolled back or released.
        status, attempt, token, alive = await claim(wk, business, job_id)
        assert (status, attempt, alive) == ("running", 1, True)
        half = await detail(sets, owner, campaign, set_id)
        assert half.set.status is SetStatus.RUNNING
        assert statuses(half) == ["ready", "ready", "pending", "pending"]
        assert statuses(half, ItemKind.COPY) == ["ready"] * 3
        assert [s for _, s in await holds(wk, business, job_id)] == (
            ["settled"] * 2 + ["held"] * 2)
        assert await balance(wk, business) == 0
        assert await stage(api, owner, campaign) == "generating"
        kept = [i.current_version_id for i in half.items if i.status is ItemStatus.READY]
        # The two calls that were in flight left no usage row: they never returned.
        rows = await usage(wk, business, job_id)
        assert sorted((r[0], r[1]) for r in rows) == [
            ("copy", "ok"), ("image", "ok"), ("image", "ok")]

        # While that lease is alive a second delivery does nothing, the job sweep skips the
        # job, and the hold sweep neither closes the set nor releases a credit.
        idle = Busy(job_id, ())
        async with Checkpoints(wk, urls[1], storage, idle) as second:
            assert await second.generate_set(business, job_id, set_id) == "duplicate"
        assert idle.asked == 0
        async with business_transaction(wk, business) as conn:
            assert await requeue_stalled(conn, job_id, uuid4().hex[:12]) == "skipped"
        assert set_id not in {o.subject_id for o in await orphaned_generations(wk, 500)}
        await reconcile_reservations(wk)
        assert await claim(wk, business, job_id) == (status, attempt, token, alive)
        assert [s for _, s in await holds(wk, business, job_id)] == (
            ["settled"] * 2 + ["held"] * 2)

        # A scheduler and a worker start. The set's queue message reaches the worker while
        # the lease is alive and is dropped.
        for module in (["adaura.workers.run", "interactive"], ["adaura.workers.scheduler"]):
            processes.append(await asyncio.to_thread(
                subprocess.Popen, [sys.executable, "-m", *module], env=env))
        await asyncio.sleep(30)
        assert await claim(wk, business, job_id) == (status, attempt, token, alive)

        if os.getenv("ADAURA_RUN_SLOW_CLOUD_TESTS") == "1":
            deadline = time.monotonic() + 330
            while (await claim(wk, business, job_id))[3] is True:
                assert time.monotonic() < deadline
                await asyncio.sleep(5)
        else:
            async with business_transaction(wk, business) as conn:
                await conn.execute(
                    "update adaura.jobs set lease_expires_at = now() - interval '1 second'"
                    " where id = %s and lease_token = %s", (job_id, token))

        # The scheduler's sweep queues the job again and the worker runs the second attempt.
        jobs = PostgresJobStore(api)
        deadline = time.monotonic() + 420
        while True:
            job = await jobs.get(owner, job_id)
            assert job is not None
            if job.status in (JobStatus.SUCCEEDED, JobStatus.FAILED):
                break
            assert time.monotonic() < deadline, job
            await asyncio.sleep(2)
        assert job.status is JobStatus.SUCCEEDED and job.attempt == 2
        done = await detail(sets, owner, campaign, set_id)
        assert done.set.status is SetStatus.COMPLETE and statuses(done) == ["ready"] * 4
        assert done.copy_ready == 3
        # The same versions as before the kill, one charge for each slot, one text call.
        assert [i.current_version_id for i in done.items
                if i.current_version_id in kept] == kept
        assert [s for _, s in await holds(wk, business, job_id)] == ["settled"] * 4
        assert await balance(wk, business) == 0
        rows = await usage(wk, business, job_id)
        assert sorted((r[0], r[1]) for r in rows) == (
            [("copy", "ok")] + [("image", "ok")] * 4)
        async with tenant_transaction(api, owner) as conn:
            cursor = await conn.execute(
                "select status::text from adaura.workflow_runs where subject_id = %s",
                (set_id,))
            assert [r[0] for r in await cursor.fetchall()] == ["completed"]
        assert await stage(api, owner, campaign) == "content_review"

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


def test_the_queue_delivers_a_set_to_the_interactive_worker(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """The whole path with real processes on the fixture models: the API commits the job with
    its outbox row and holds, the scheduler relays it to Redis, and the interactive worker
    generates, stores and charges. Both item tasks take the same road: a free overlay
    (``item_render``) and a paid new picture (``item_generate``)."""
    prefix = f"adaura-test-{uuid4()}"
    env = {**os.environ, "ADAURA_QUEUE_PREFIX": prefix, "ADAURA_AI_PROVIDER": "fixture",
           "ADAURA_IMAGE_PROVIDER": "fixture", "ADAURA_TEXT_PROVIDER": "fixture"}

    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 11)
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
        assert await balance(wk, business) == 2
        first = done.items[0]
        overlay = await PostgresStudioStore(api).start(
            owner, campaign, requested.set.id, first.id, Action.OVERLAY,
            {"kind": "limited_offer"}, 1, item_gate)
        await finished(overlay.job_id)
        after = await detail(sets, owner, campaign, requested.set.id)
        drawn = after.versions[after.items[0].current_version_id]  # type: ignore[index]
        assert (drawn.number, drawn.origin) == (2, "overlay")
        assert await balance(wk, business) == 2
        paid = await PostgresStudioStore(api).start(
            owner, campaign, requested.set.id, first.id, Action.REGENERATE, {}, 2, item_gate)
        assert paid.dropped == ("overlay",)
        await finished(paid.job_id)
        after = await detail(sets, owner, campaign, requested.set.id)
        fresh = after.versions[after.items[0].current_version_id]  # type: ignore[index]
        assert (fresh.number, fresh.origin, fresh.overlays) == (3, "regenerated", ())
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
