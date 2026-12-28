"""Models and fittings on the Supabase Cloud test project as the real runtime roles (P3.2,
FR-042, D35, D37, D40).

The stores run as ``adaura_api``; the generation worker, its usage rows and the clean-up ticks
run as ``adaura_worker`` against real Supabase Storage. The image model is the fixture: it draws
real pictures marked FIXTURE, so this is ``cloud`` evidence for our logic and not evidence of
any provider's behavior. Needs the ``models_and_fittings`` migration,
``ADAURA_SUPABASE_URL`` / ``ADAURA_SUPABASE_SECRET_KEY`` and ``ADAURA_TEST_OPS_DATABASE_URL``.
Every file a test stores is deleted again at the end. Never ``postgres``.

``ADAURA_RUN_SLOW_CLOUD_TESTS=1`` also waits out the five-minute grace period after which a
failed job's credit hold is released.
"""

import asyncio
import io
import os
import subprocess
import sys
import time
from collections.abc import Awaitable, Callable, Iterator
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import psycopg
import pytest
from PIL import Image
from psycopg_pool import AsyncConnectionPool
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis import Redis

from adaura.adapters.ai.image import FIXTURE_MODEL, FixtureImageModel, ImageRequest, ImageResult
from adaura.adapters.ai_usage import PostgresUsageMeter, model_that_answered, spend_today
from adaura.adapters.assets import PostgresAssetStore
from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.credits import orphaned_reservations
from adaura.adapters.fittings import PostgresFittingStore
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.models import (
    CREATIVE_POLICY,
    MODEL_TASK,
    PostgresModelStore,
    models_to_purge,
    orphaned_generations,
)
from adaura.adapters.quotes import (
    FITTING_OPERATION,
    MODEL_OPERATION,
    PaidGate,
    PaidRefused,
    QuoteStore,
)
from adaura.adapters.storage import SupabaseStorage, make_storage
from adaura.adapters.tenancy import Member, business_transaction, resolve_member, tenant_transaction
from adaura.domain.billing.spend_guard import Caps
from adaura.domain.brand.rules import plan_save
from adaura.domain.campaigns.campaigns import (
    CampaignInputs,
    Objective,
    PresentationMode,
    plan_edit,
)
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, JobStatus
from adaura.domain.creative.assets import AssetKind, AssetStatus, Rendition
from adaura.domain.creative.fitting import Decision, Fitting, FittingRefused, FittingStatus
from adaura.domain.creative.models import (
    CONSENT_VERSION,
    ModelRefused,
    ModelSource,
    ModelStatus,
)
from adaura.settings import ApiSettings, WorkerSettings
from adaura.workers.assets import validate_upload
from adaura.workers.backups import Lineup
from adaura.workers.creative import CreativeRuntime, reconcile_reservations
from adaura.workers.runtime import TaskContext, run_durable
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone
from tests.integration.fixture_ai import FIXTURE_AI

pytestmark = pytest.mark.integration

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
# Wide enough that nothing another test spent today can trip them.
OPEN = Caps(calls_per_business=100_000, usd_micros_per_business=10**12,
            usd_micros_global=10**12)
GATE = PaidGate(OPEN, True)
WANTED = ("Studio model", "tall, short hair", "standing_front",
          "A woman in her thirties, plain studio background.")
RATE = 4  # the sandbox rate of both operations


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


Scenario = Callable[[AsyncConnectionPool, AsyncConnectionPool, SupabaseStorage, Tenants],
                    Awaitable[None]]


def run(urls: tuple[str, str, str], scenario: Scenario, t: Tenants) -> None:
    settings = WorkerSettings()
    key = settings.supabase_secret_key
    if settings.supabase_url is None or key is None:
        pytest.skip("Set ADAURA_SUPABASE_URL and ADAURA_SUPABASE_SECRET_KEY for storage checks.")

    async def go() -> None:
        storage = make_storage(settings.supabase_url, key.get_secret_value(),
                               settings.storage_bucket)
        assert storage is not None
        try:
            async with (
                AsyncConnectionPool(urls[0], min_size=1, max_size=4, open=False,
                                    timeout=30) as api,
                AsyncConnectionPool(urls[1], min_size=1, max_size=4, open=False,
                                    timeout=30) as worker,
            ):
                try:
                    await scenario(api, worker, storage, t)
                finally:
                    await remove_files(api, worker, storage, t)
        finally:
            await storage.aclose()

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


async def remove_files(api: AsyncConnectionPool, worker: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
    """Delete every file the test businesses stored, generated images included."""
    for business, person in (("a", "u1"), ("b", "u4")):
        async with api.connection() as conn:
            member = await resolve_member(conn, t.user(person), t.org(business))
        if member is None:
            continue
        async with business_transaction(worker, member.business_id) as scoped:
            found = await scoped.execute(
                "select original_key, clean_key, preview_key from adaura.assets")
            keys = [key for row in await found.fetchall() for key in row if key]
        await storage.delete(keys)


async def member_of(pool: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with pool.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


def grant(ops_url: str, business_id: UUID, credits: int) -> None:
    with psycopg.connect(ops_url, autocommit=True) as conn:
        conn.execute("select adaura.grant_test_entitlement(%s, 'sandbox_starter', %s, 1, %s)",
                     (business_id, credits, "P3.2 models cloud test"))


async def campaign_for(api: AsyncConnectionPool, owner: Member,
                       mode: PresentationMode = PresentationMode.ON_MODEL) -> UUID:
    brand = PostgresBrandStore(api)
    current = await brand.get(owner)
    await brand.save(owner, plan_save(current, BRAND, "finish", current.revision, None,
                                      owner.role), current.revision)
    inputs = CampaignInputs("Winter launch", Objective.SALES, "Wool shawl",
                            "Hand-woven, with a border.", mode)
    return (await PostgresCampaignStore(api).create(owner, inputs)).id


def png(shade: int) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (900, 1200), (shade, 30, 90)).save(buffer, format="PNG")
    return buffer.getvalue()


async def ready_upload(store: PostgresAssetStore, worker: AsyncConnectionPool,
                       storage: SupabaseStorage, member: Member, kind: AssetKind,
                       shade: int = 180) -> UUID:
    """Upload a picture the way a browser does and run its check."""
    data = png(shade)
    ticket = await store.create_intent(member, "image/png", len(data), kind)
    async with httpx.AsyncClient(timeout=30) as client:
        sent = await client.put(ticket.upload_url, content=data,
                                headers={"content-type": "image/png"})
    assert sent.status_code == 200
    done = await store.complete(member, ticket.asset.id)
    assert done.job_id is not None
    assert await validate_upload(worker, storage, ImageChecker(1), member.business_id,
                                 done.job_id, done.id) == "ready"
    return done.id


async def balance(worker: AsyncConnectionPool, business_id: UUID) -> int:
    """Credits the business can still spend: holds are already taken out."""
    async with business_transaction(worker, business_id) as conn:
        cursor = await conn.execute(
            "select monthly_available + top_up_available from adaura.credit_balances"
            " where business_id = %s", (business_id,))
        row = await cursor.fetchone()
    return int(row[0]) if row else 0


async def usage(worker: AsyncConnectionPool, business_id: UUID,
                job_id: UUID) -> list[tuple[Any, ...]]:
    async with business_transaction(worker, business_id) as conn:
        cursor = await conn.execute(
            "select capability, outcome, attempt, provider, model, image_count, operation_key,"
            " estimated_usd_micros from adaura.ai_usage where job_id = %s order by created_at",
            (job_id,))
        return list(await cursor.fetchall())


def creative(worker: AsyncConnectionPool, storage: SupabaseStorage,
             image_model: Any = None) -> CreativeRuntime:
    model = image_model or FixtureImageModel()
    return CreativeRuntime(worker, Lineup(model), Lineup(model), storage, ImageChecker(1),
                           OPEN, PostgresUsageMeter(worker))


async def as_member(api: AsyncConnectionPool, member: Member, statement: str,
                    *values: object) -> str | None:
    """Run plain SQL as the API role for this member. Returns the SQLSTATE it was refused
    with, or None when the database let it through."""
    try:
        async with tenant_transaction(api, member) as conn:
            await conn.execute(statement, values)
    except psycopg.errors.Error as error:
        return error.sqlstate
    return None


async def as_worker(worker: AsyncConnectionPool, business_id: UUID, statement: str,
                    *values: object) -> str | None:
    try:
        async with business_transaction(worker, business_id) as conn:
            await conn.execute(statement, values)
    except psycopg.errors.Error as error:
        return error.sqlstate
    return None


async def fitting_of(fittings: PostgresFittingStore, member: Member, campaign: UUID,
                     fitting_id: UUID) -> Fitting:
    overview = await fittings.overview(member, campaign)
    assert overview is not None
    return next(f for f in overview.fittings if f.id == fitting_id)


async def delivered(fittings: PostgresFittingStore, worker: AsyncConnectionPool,
                    storage: SupabaseStorage, member: Member, campaign: UUID) -> Fitting:
    """Request a fitting and run its job on the fixture image model."""
    fitting, job_id = await fittings.request(member, campaign, GATE)
    runtime = creative(worker, storage)
    assert await runtime.generate_fitting(member.business_id, job_id, fitting.id) == "succeeded"
    made = await fitting_of(fittings, member, campaign, fitting.id)
    assert made.status is FittingStatus.GENERATED and made.result_asset_id is not None
    return made


def test_an_on_model_campaign_is_ready_after_one_accepted_fitting(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor, viewer = [await member_of(api, t, "a", p) for p in ("u1", "u2", "u3")]
        owner_b = await member_of(api, t, "b", "u4")
        business = owner.business_id
        grant(urls[2], business, 12)
        campaign = await campaign_for(api, owner)
        assets = PostgresAssetStore(api, storage)
        models, fittings = PostgresModelStore(api), PostgresFittingStore(api)
        photo = await ready_upload(assets, wk, storage, owner, AssetKind.MODEL_PHOTO)
        product = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        assert [a.id for a in await assets.recent(owner, None, 50, AssetKind.MODEL_PHOTO)] == [
            photo]

        # A model needs the current consent, a checked model photo of this business, once.
        for version, confirmed in ((CONSENT_VERSION, False), ("model-consent.v0", True)):
            with pytest.raises(ModelRefused, match="consent_required"):
                await models.upload(owner, photo, "Ayesha", version, confirmed)
        for member, asset_id in ((owner, product), (owner_b, photo), (owner, uuid4())):
            with pytest.raises(ModelRefused, match="asset_not_usable"):
                await models.upload(member, asset_id, "Ayesha", CONSENT_VERSION, True)
        model = await models.upload(editor, photo, "  Ayesha   K. ", CONSENT_VERSION, True)
        assert (model.display_name, model.source, model.status, model.asset_id) == (
            "Ayesha K.", ModelSource.UPLOADED, ModelStatus.READY, photo)
        with pytest.raises(ModelRefused, match="asset_not_usable"):
            await models.upload(owner, photo, "Again", CONSENT_VERSION, True)
        # The database stamped who confirmed the consent, from the transaction's user.
        async with business_transaction(wk, business) as conn:
            cursor = await conn.execute(
                "select consent_statement_version, consent_confirmed_by,"
                " consent_confirmed_at is not null, created_by from adaura.fashion_models"
                " where id = %s", (model.id,))
            assert await cursor.fetchone() == (CONSENT_VERSION, editor.user_id, True,
                                               editor.user_id)

        # Selecting the model.
        before = await fittings.overview(viewer, campaign)
        assert before is not None and not before.readiness.ready
        assert before.readiness.missing == ("model", "product_image", "fitting")
        revision = before.inputs.revision
        with pytest.raises(FittingRefused, match="stale_revision"):
            await fittings.select_model(owner, campaign, model.id, revision + 5)
        with pytest.raises(ModelRefused, match="not_found"):
            await fittings.select_model(owner, campaign, uuid4(), revision)
        with pytest.raises(FittingRefused, match="not_found"):
            await fittings.select_model(owner_b, campaign, model.id, revision)
        selected = await fittings.select_model(editor, campaign, model.id, revision)
        assert selected.inputs.model is not None and selected.inputs.model.id == model.id
        assert selected.inputs.revision == revision + 1
        with pytest.raises(FittingRefused) as missing:
            await fittings.request(editor, campaign, GATE)
        assert missing.value.code == "fitting_inputs_missing"
        assert missing.value.missing == ("product_image",)
        await assets.save_creative_input(owner, campaign, [product], product, 0)

        # One fitting at a time; the credits are held when it is requested.
        start = await balance(wk, business)
        assert start == 12
        fitting, job_id = await fittings.request(editor, campaign, GATE)
        assert (fitting.status, fitting.job_id, fitting.model_id, fitting.product_asset_id) == (
            FittingStatus.GENERATING, job_id, model.id, product)
        assert await balance(wk, business) == start - RATE
        with pytest.raises(FittingRefused, match="fitting_in_progress"):
            await fittings.request(owner, campaign, GATE)
        with pytest.raises(FittingRefused, match="not_decidable"):
            await fittings.decide(owner, campaign, fitting.id, Decision.ACCEPTED,
                                  fitting.revision)

        runtime = creative(wk, storage)
        assert await runtime.generate_fitting(business, job_id, fitting.id) == "succeeded"
        # A redelivered message for a finished job does nothing.
        assert await runtime.generate_fitting(business, job_id, fitting.id) == "duplicate"
        assert await balance(wk, business) == start - RATE  # charged once
        assert await usage(wk, business, job_id) == [
            ("image", "ok", 1, "fixture", FIXTURE_MODEL, 1, f"{FITTING_OPERATION}:{job_id}", 0)]
        async with business_transaction(wk, business) as conn:
            assert await model_that_answered(conn, job_id) == FIXTURE_MODEL
            assert await model_that_answered(conn, uuid4()) is None
        job = await PostgresJobStore(api).get(owner, job_id)
        assert job is not None and job.status is JobStatus.SUCCEEDED and job.attempt == 1
        assert await PostgresJobStore(api).get(owner_b, job_id) is None

        made = await fitting_of(fittings, viewer, campaign, fitting.id)
        assert made.status is FittingStatus.GENERATED and made.result_asset_id is not None
        pending = await fittings.overview(owner, campaign)
        assert pending is not None and pending.readiness.missing == ("fitting",)
        # The result is a generated asset: served by a signed link, kept apart from uploads.
        result = await assets.get(owner, made.result_asset_id)
        assert result is not None and result.kind is AssetKind.GENERATED
        assert result.status is AssetStatus.READY and result.job_id == job_id
        assert (result.width, result.height) == (1024, 1280)
        assert made.result_asset_id not in {a.id for a in await assets.recent(owner, None, 50)}
        link = await assets.view(viewer, made.result_asset_id, Rendition.PREVIEW)
        assert f"/g/{made.result_asset_id}/" in link.url
        async with httpx.AsyncClient(timeout=30) as client:
            served = await client.get(link.url)
        assert served.status_code == 200 and served.headers["content-type"] == "image/jpeg"
        assert await assets.get(owner_b, made.result_asset_id) is None

        # The decision: an Owner or Editor, the current revision, once.
        with pytest.raises(FittingRefused, match="forbidden"):
            await fittings.decide(viewer, campaign, made.id, Decision.ACCEPTED, made.revision)
        with pytest.raises(FittingRefused, match="stale_revision"):
            await fittings.decide(editor, campaign, made.id, Decision.ACCEPTED,
                                  made.revision + 1)
        with pytest.raises(FittingRefused, match="not_found"):
            await fittings.decide(owner_b, campaign, made.id, Decision.ACCEPTED, made.revision)
        accepted = await fittings.decide(editor, campaign, made.id, Decision.ACCEPTED,
                                         made.revision)
        assert accepted.status is FittingStatus.ACCEPTED
        assert accepted.decided_by == editor.user_id and accepted.decided_at is not None
        with pytest.raises(FittingRefused, match="already_decided"):
            await fittings.decide(owner, campaign, made.id, Decision.REJECTED,
                                  accepted.revision)
        ready = await fittings.overview(owner, campaign)
        assert ready is not None and ready.readiness.ready
        assert ready.readiness.accepted_fitting_id == made.id
        assert await balance(wk, business) == start - RATE

        # Business B sees none of it: not the model, the fittings, or the usage.
        assert await fittings.overview(owner_b, campaign) is None
        assert await models.get(owner_b, model.id) is None
        assert await models.list(owner_b, True) == []
        for table in ("fashion_models", "campaign_fittings", "ai_usage"):
            count = f"select count(*) from adaura.{table}"  # noqa: S608 -- constant names
            async with tenant_transaction(api, owner_b) as conn:
                assert await (await conn.execute(count)).fetchone() == (0,)
            async with business_transaction(wk, owner_b.business_id) as conn:
                assert await (await conn.execute(count)).fetchone() == (0,)
        async with tenant_transaction(api, owner_b) as conn:
            assert (await spend_today(conn)).business_calls == 0
        async with tenant_transaction(api, owner) as conn:
            assert (await spend_today(conn)).business_calls == 1

        # Switching the campaign to product-only supersedes the fitting and skips the step.
        store = PostgresCampaignStore(api)
        current = await store.get(owner, campaign)
        assert current is not None
        await store.update(owner, campaign, plan_edit(
            current, {"presentation_mode": "product_only"}, current.revision, owner.role),
            current.revision)
        product_only = await fittings.overview(owner, campaign)
        assert product_only is not None and product_only.readiness.ready
        assert product_only.readiness.accepted_fitting_id is None
        assert (await fitting_of(fittings, owner, campaign, made.id)).status is (
            FittingStatus.SUPERSEDED)
        with pytest.raises(FittingRefused, match="not_on_model"):
            await fittings.request(owner, campaign, GATE)
        with pytest.raises(FittingRefused, match="not_on_model"):
            await fittings.select_model(owner, campaign, model.id,
                                        product_only.inputs.revision)

    run(urls, scenario, tenants)


def test_changed_inputs_supersede_fittings_and_stale_ones_cannot_be_accepted(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor = [await member_of(api, t, "a", p) for p in ("u1", "u2")]
        business = owner.business_id
        grant(urls[2], business, 24)
        campaign = await campaign_for(api, owner)
        assets = PostgresAssetStore(api, storage)
        models, fittings = PostgresModelStore(api), PostgresFittingStore(api)
        photo = await ready_upload(assets, wk, storage, owner, AssetKind.MODEL_PHOTO)
        first = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 60)
        second = await ready_upload(assets, wk, storage, owner, AssetKind.PRODUCT, 200)
        model = await models.upload(owner, photo, "Ayesha", CONSENT_VERSION, True)

        async def revision() -> int:
            overview = await fittings.overview(owner, campaign)
            assert overview is not None
            return overview.inputs.revision

        async def main_image(asset_id: UUID) -> None:
            current = await assets.creative_input(owner, campaign)
            await assets.save_creative_input(owner, campaign, [first, second], asset_id,
                                             current.revision)

        await fittings.select_model(owner, campaign, model.id, await revision())
        await assets.save_creative_input(owner, campaign, [first, second], first, 0)
        one = await delivered(fittings, wk, storage, editor, campaign)
        one = await fittings.decide(owner, campaign, one.id, Decision.ACCEPTED, one.revision)
        assert await balance(wk, business) == 20

        # 1. Another main image supersedes the accepted fitting in the same transaction.
        await main_image(second)
        superseded = await fitting_of(fittings, owner, campaign, one.id)
        assert superseded.status is FittingStatus.SUPERSEDED
        assert superseded.decided_by == owner.user_id  # the record of the decision stays
        overview = await fittings.overview(owner, campaign)
        assert overview is not None and overview.readiness.missing == ("fitting",)
        with pytest.raises(FittingRefused, match="fitting_stale"):
            await fittings.decide(owner, campaign, one.id, Decision.ACCEPTED,
                                  superseded.revision)

        # 2. Inputs changed before the job starts: it fails, calls no model, charges nothing.
        two, job_two = await fittings.request(editor, campaign, GATE)
        assert await balance(wk, business) == 16
        await fittings.select_model(owner, campaign, None, await revision())
        runtime = creative(wk, storage)
        assert await runtime.generate_fitting(business, job_two, two.id) == "failed"
        failed = await fitting_of(fittings, owner, campaign, two.id)
        assert (failed.status, failed.failure_code, failed.result_asset_id) == (
            FittingStatus.FAILED, "inputs_changed", None)
        assert await balance(wk, business) == 20 and await usage(wk, business, job_two) == []
        job = await PostgresJobStore(api).get(owner, job_two)
        assert job is not None and job.status is JobStatus.FAILED and job.user_message

        # 3. Inputs changed while the model works: the image is stored and charged, and the
        #    fitting is delivered as superseded.
        await fittings.select_model(owner, campaign, model.id, await revision())
        three, job_three = await fittings.request(editor, campaign, GATE)

        class ChangedMeanwhile(FixtureImageModel):
            async def generate(self, request: ImageRequest) -> ImageResult:
                await main_image(first)
                return await super().generate(request)

        late = creative(wk, storage, ChangedMeanwhile())
        assert await late.generate_fitting(business, job_three, three.id) == "succeeded"
        stale = await fitting_of(fittings, owner, campaign, three.id)
        assert stale.status is FittingStatus.SUPERSEDED and stale.result_asset_id is not None
        assert await balance(wk, business) == 16
        assert [row[1] for row in await usage(wk, business, job_three)] == ["ok"]
        with pytest.raises(FittingRefused, match="fitting_stale"):
            await fittings.decide(owner, campaign, three.id, Decision.ACCEPTED, stale.revision)

        # 4. The database's own rules, with the store's checks bypassed.
        four, job_four = await fittings.request(editor, campaign, GATE)
        update = "update adaura.campaign_fittings set status = %s where id = %s"
        # While it is generating: the API cannot deliver it, the worker cannot decide it.
        assert await as_member(api, owner, update, "generated", four.id) == "42501"
        assert await as_worker(wk, business, update, "accepted", four.id) == "42501"
        # The worker cannot deliver it with an image another job made.
        assert stale.result_asset_id is not None
        assert await as_worker(
            wk, business, "update adaura.campaign_fittings set status = 'generated',"
            " result_asset_id = %s where id = %s", stale.result_asset_id, four.id) == "23514"
        assert await runtime.generate_fitting(business, job_four, four.id) == "succeeded"
        four = await fitting_of(fittings, owner, campaign, four.id)
        assert four.status is FittingStatus.GENERATED
        # Decided once more by nobody but a member: the worker has no user to decide as.
        assert await as_worker(wk, business, update, "accepted", four.id) == "42501"
        # A fitting's inputs and result cannot be rewritten by the API role.
        for column, value in (("result_asset_id", stale.result_asset_id), ("model_id", model.id),
                              ("input_fingerprint", "0" * 64), ("decided_by", owner.user_id)):
            rewrite = f"update adaura.campaign_fittings set {column} = %s where id = %s"  # noqa: S608 -- constant names
            assert await as_member(api, owner, rewrite, value, four.id) == "42501"
        assert await as_member(api, owner, "delete from adaura.campaign_fittings") == "42501"
        # The campaign's model moved without the store (plain SQL): the fitting no longer
        # matches, and neither the store nor the database accepts it.
        assert await as_member(api, owner, "update adaura.campaigns set model_id = null"
                               " where id = %s", campaign) is None
        with pytest.raises(FittingRefused, match="fitting_stale"):
            await fittings.decide(owner, campaign, four.id, Decision.ACCEPTED, four.revision)
        assert await as_member(api, owner, update, "accepted", four.id) == "AD006"
        # Rejecting a stale fitting is harmless and allowed.
        rejected = await fittings.decide(editor, campaign, four.id, Decision.REJECTED,
                                         four.revision)
        assert rejected.status is FittingStatus.REJECTED and rejected.decided_by == editor.user_id
        assert await as_member(api, owner, update, "accepted", four.id) == "42501"
        # A campaign cannot point at another business's model or one that does not exist.
        assert await as_member(api, owner, "update adaura.campaigns set model_id = %s"
                               " where id = %s", uuid4(), campaign) in ("23514", "23503")

        # 5. Archiving the model supersedes what was made with it and is final.
        await fittings.select_model(owner, campaign, model.id, await revision())
        five = await delivered(fittings, wk, storage, editor, campaign)
        five = await fittings.decide(owner, campaign, five.id, Decision.ACCEPTED, five.revision)
        ready = await fittings.overview(owner, campaign)
        assert ready is not None and ready.readiness.accepted_fitting_id == five.id
        current = await models.get(owner, model.id)
        assert current is not None
        with pytest.raises(ModelRefused, match="stale_revision"):
            await models.archive(owner, model.id, current.revision + 1)
        archived = await models.archive(editor, model.id, current.revision)
        assert archived.archived_at is not None and not archived.usable
        assert (await fitting_of(fittings, owner, campaign, five.id)).status is (
            FittingStatus.SUPERSEDED)
        after = await fittings.overview(owner, campaign)
        assert after is not None and after.readiness.missing == ("model", "fitting")
        with pytest.raises(ModelRefused, match="already_archived"):
            await models.archive(owner, model.id, archived.revision)
        with pytest.raises(ModelRefused, match="model_not_ready"):
            await fittings.select_model(owner, campaign, model.id, await revision())
        with pytest.raises(FittingRefused, match="fitting_inputs_missing"):
            await fittings.request(owner, campaign, GATE)
        assert await models.list(owner, False) == []
        assert [m.id for m in await models.list(owner, True)] == [model.id]
        # An archive cannot be undone, and the purge leaves a fresh archive alone.
        assert await as_member(api, owner, "update adaura.fashion_models set archived_at = null"
                               " where id = %s", model.id) is None
        kept = await models.get(owner, model.id)
        assert kept is not None and kept.archived_at == archived.archived_at
        assert all(target.model_id != model.id for target in await models_to_purge(wk, 500))
        # Three images were stored and charged; the failed request cost nothing.
        assert await balance(wk, business) == 24 - 4 * RATE

    run(urls, scenario, tenants)


def test_a_generated_model_is_paid_for_once_and_shortcuts_are_refused(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor, viewer = [await member_of(api, t, "a", p) for p in ("u1", "u2", "u3")]
        owner_b = await member_of(api, t, "b", "u4")
        business = owner.business_id
        grant(urls[2], business, 8)
        models, assets = PostgresModelStore(api), PostgresAssetStore(api, storage)

        # The price before the click, for any member, holding nothing.
        quote = await QuoteStore(api).quote(viewer, MODEL_OPERATION)
        assert (quote.credits, quote.available, quote.affordable) == (RATE, 8, True)
        other = await QuoteStore(api).quote(owner_b, FITTING_OPERATION)
        assert (other.credits, other.available, other.affordable) == (RATE, 0, False)

        # A refused request leaves nothing behind: no model, no job, no hold.
        closed = Caps(0, 10**12, 10**12)
        paused = Caps(100_000, 10**12, 0)
        for gate, code in ((PaidGate(closed, True), "ai_budget_reached"),
                           (PaidGate(paused, True), "ai_paused"),
                           (PaidGate(OPEN, False), "generation_unavailable"),
                           (PaidGate(OPEN, True, quote.rate_version + 1), "quote_changed")):
            with pytest.raises(PaidRefused) as refused:
                await models.generate(editor, *WANTED, gate)
            assert refused.value.code == code
        assert refused.value.quote is not None
        assert refused.value.quote.rate_version == quote.rate_version
        assert await models.list(owner, True) == [] and await balance(wk, business) == 8
        async with tenant_transaction(api, owner) as conn:
            cursor = await conn.execute(
                "select (select count(*) from adaura.jobs where kind = 'creative.generate_model'),"
                " (select count(*) from adaura.credit_reservations)")
            assert await cursor.fetchone() == (0, 0)

        # The model declines: the model fails with a reason, the hold comes back, and the
        # call is still metered.
        gate = PaidGate(OPEN, True, quote.rate_version)
        declined, job_one = await models.generate(editor, *WANTED, gate)
        assert (declined.status, declined.source, declined.job_id, declined.usable) == (
            ModelStatus.GENERATING, ModelSource.GENERATED, job_one, False)
        assert declined.description is not None
        assert declined.description.direction == WANTED[3]
        assert await balance(wk, business) == 4
        refusing = creative(wk, storage, FixtureImageModel([0]))
        assert await refusing.generate_model(business, job_one, declined.id) == "failed"
        failed = await models.get(owner, declined.id)
        assert failed is not None and failed.asset_id is None
        assert (failed.status, failed.failure_code) == (ModelStatus.FAILED, "model_refused")
        assert await balance(wk, business) == 8
        assert [row[:6] for row in await usage(wk, business, job_one)] == [
            ("image", "refused", 1, "fixture", FIXTURE_MODEL, 0)]

        # Delivered: stored under g/, charged once, even when the message arrives twice.
        made, job_two = await models.generate(editor, *WANTED, gate)
        runtime = creative(wk, storage)
        assert await runtime.generate_model(business, job_two, made.id) == "succeeded"
        assert await runtime.generate_model(business, job_two, made.id) == "duplicate"
        model = await models.get(viewer, made.id)
        assert model is not None and model.usable and model.asset_id is not None
        assert await balance(wk, business) == 4
        assert [row[:3] for row in await usage(wk, business, job_two)] == [("image", "ok", 1)]
        picture = await assets.get(owner, model.asset_id)
        assert picture is not None and picture.kind is AssetKind.GENERATED
        assert picture.job_id == job_two
        async with business_transaction(wk, business) as conn:
            cursor = await conn.execute(
                "select model, prompt_version from adaura.fashion_models where id = %s",
                (model.id,))
            assert await cursor.fetchone() == (FIXTURE_MODEL, "image.v1")

        # The database refuses what the stores never ask for. As the API role:
        third, job_three = await models.generate(editor, *WANTED, gate)
        assert await balance(wk, business) == 0
        for statement, values in (
            ("update adaura.fashion_models set status = 'ready' where id = %s", (third.id,)),
            ("update adaura.fashion_models set asset_id = %s where id = %s",
             (model.asset_id, third.id)),
            ("update adaura.fashion_models set display_name = 'Other' where id = %s",
             (model.id,)),
            ("delete from adaura.fashion_models", ()),
            ("insert into adaura.fashion_models (id, business_id, display_name, source, status)"
             " values (%s, %s, 'Shortcut', 'generated', 'ready')", (uuid4(), business)),
            ("update adaura.ai_usage set estimated_usd_micros = 0", ()),
            ("delete from adaura.ai_usage", ()),
            ("insert into adaura.ai_usage (business_id, operation_key, attempt, capability,"
             " provider, model, outcome, latency_ms, estimated_usd_micros, price_table_version)"
             " values (%s, 'x', 1, 'image', 'fixture', 'fixture-image-v1', 'ok', 1, 0, 'v')",
             (business,)),
            ("select * from adaura.orphaned_reservations(10)", ()),
            ("select * from adaura.orphaned_generations(10)", ()),
            ("select * from adaura.models_to_purge(10)", ()),
        ):
            assert await as_member(api, owner, statement, *values) == "42501", statement
        # A generated image cannot be passed off as an upload, nor a model made without the
        # consent to a checked model photo.
        assert await as_member(
            api, owner, "insert into adaura.assets (id, business_id, kind,"
            " declared_content_type, declared_bytes, original_key)"
            " values (%s, %s, 'generated', 'image/png', 1, 'x')", uuid4(), business) == "42501"
        assert await as_member(
            api, owner, "insert into adaura.fashion_models (id, business_id, display_name,"
            " source, asset_id, consent_statement_version)"
            " values (%s, %s, 'Shortcut', 'uploaded', %s, %s)",
            uuid4(), business, model.asset_id, CONSENT_VERSION) == "23514"
        # As the worker: it creates no models or fittings, archives nothing, and can finish a
        # generation only with the image that generation's own job made, and only once.
        for statement, values in (
            ("insert into adaura.fashion_models (id, business_id, display_name, source)"
             " values (%s, %s, 'Shortcut', 'generated')", (uuid4(), business)),
            ("update adaura.fashion_models set archived_at = now() where id = %s", (model.id,)),
            ("update adaura.fashion_models set status = 'failed', failure_code = 'x'"
             " where id = %s", (model.id,)),
            ("update adaura.ai_usage set outcome = 'ok'", ()),
            ("delete from adaura.ai_usage", ()),
            ("delete from adaura.fashion_models", ()),
        ):
            assert await as_worker(wk, business, statement, *values) == "42501", statement
        assert await as_worker(
            wk, business, "update adaura.fashion_models set status = 'ready', asset_id = %s"
            " where id = %s", model.asset_id, third.id) == "23514"
        still = await models.get(owner, third.id)
        assert still is not None and still.status is ModelStatus.GENERATING

        # With every credit held or spent, the next request is refused with the numbers.
        with pytest.raises(PaidRefused) as short:
            await models.generate(editor, *WANTED, gate)
        assert short.value.code == "insufficient_credits" and short.value.quote is not None
        assert (short.value.quote.credits, short.value.quote.available) == (RATE, 0)
        assert len(await models.list(owner, True)) == 3
        assert await runtime.generate_model(business, job_three, third.id) == "succeeded"
        assert await balance(wk, business) == 0

        # Business B sees none of these models, and cannot archive one.
        assert await models.list(owner_b, True) == []
        with pytest.raises(ModelRefused, match="not_found"):
            await models.archive(owner_b, model.id, model.revision)

    run(urls, scenario, tenants)


def test_the_reconciler_fails_orphaned_rows_and_never_touches_a_live_hold(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 8)
        models = PostgresModelStore(api)
        dead, dead_job = await models.generate(owner, *WANTED, GATE)
        live, live_job = await models.generate(owner, *WANTED, GATE)
        assert await balance(wk, business) == 0

        # A worker that died for good: its job ends failed while the model still says
        # generating and the credits are still held.
        async def dies(ctx: TaskContext) -> None:
            raise JobFailure(FailureClass.INVALID_INPUT, "worker_died", "The worker stopped.")

        assert await run_durable(wk, business, dead_job, MODEL_TASK, CREATIVE_POLICY,
                                 dies) == "failed"
        assert dead.id in {o.subject_id for o in await orphaned_generations(wk, 500)}

        await reconcile_reservations(wk)
        failed = await models.get(owner, dead.id)
        assert failed is not None
        assert (failed.status, failed.failure_code) == (ModelStatus.FAILED,
                                                        "attempts_exhausted")
        waiting = await models.get(owner, live.id)
        assert waiting is not None and waiting.status is ModelStatus.GENERATING
        # Inside the grace period nothing is released, and a queued job's hold never is.
        assert all(row[0] != business for row in await orphaned_reservations(wk, 500))
        assert await balance(wk, business) == 0
        assert dead.id not in {o.subject_id for o in await orphaned_generations(wk, 500)}

        released = 0
        if os.getenv("ADAURA_RUN_SLOW_CLOUD_TESTS") == "1":
            await asyncio.sleep(310)
            async with AsyncConnectionPool(urls[1], min_size=1, max_size=2, open=False,
                                           timeout=30) as fresh:
                assert [row[0] for row in await orphaned_reservations(fresh, 500)
                        if row[0] == business] == [business]
                await reconcile_reservations(fresh)
                # The dead job's credits are back; the queued job's are still held.
                released = RATE
                assert await balance(fresh, business) == released
                assert all(row[0] != business
                           for row in await orphaned_reservations(fresh, 500))
                await reconcile_reservations(fresh)
                assert await balance(fresh, business) == released
        # The queued job still runs and is charged; nothing is left waiting behind the test.
        async with AsyncConnectionPool(urls[1], min_size=1, max_size=2, open=False,
                                       timeout=30) as later:
            runtime = creative(later, storage)
            assert await runtime.generate_model(business, live_job, live.id) == "succeeded"
            assert await balance(later, business) == released

    run(urls, scenario, tenants)


def test_the_queue_delivers_a_model_and_a_fitting_to_the_interactive_worker(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    """The whole path with real processes on the fixture image model: the API commits each
    job with its outbox row and credit hold, the scheduler relays it to Redis, and the
    interactive worker generates, stores and charges."""
    prefix = f"adaura-test-{uuid4()}"
    env = {**os.environ, "ADAURA_QUEUE_PREFIX": prefix, **FIXTURE_AI}
    processes = [
        subprocess.Popen([sys.executable, "-m", "adaura.workers.run", "interactive"], env=env),
        subprocess.Popen([sys.executable, "-m", "adaura.workers.scheduler"], env=env),
    ]
    try:

        async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                           storage: SupabaseStorage, t: Tenants) -> None:
            owner = await member_of(api, t, "a", "u1")
            business = owner.business_id
            grant(urls[2], business, 8)
            jobs = PostgresJobStore(api)
            assets = PostgresAssetStore(api, storage)
            models, fittings = PostgresModelStore(api), PostgresFittingStore(api)

            async def finished(job_id: UUID) -> None:
                deadline = time.monotonic() + 150
                job = None
                while time.monotonic() < deadline:
                    job = await jobs.get(owner, job_id)
                    if job is not None and job.status in (JobStatus.SUCCEEDED,
                                                          JobStatus.FAILED):
                        break
                    await asyncio.sleep(1)
                assert job is not None and job.status is JobStatus.SUCCEEDED, job
                assert job.attempt == 1

            async def sent(kind: AssetKind, shade: int) -> UUID:
                data = png(shade)
                ticket = await assets.create_intent(owner, "image/png", len(data), kind)
                async with httpx.AsyncClient(timeout=30) as client:
                    await client.put(ticket.upload_url, content=data,
                                     headers={"content-type": "image/png"})
                done = await assets.complete(owner, ticket.asset.id)
                assert done.job_id is not None
                await finished(done.job_id)
                return done.id

            generated, model_job = await models.generate(owner, *WANTED, GATE)
            await finished(model_job)
            model = await models.get(owner, generated.id)
            assert model is not None and model.usable and model.asset_id is not None

            campaign = await campaign_for(api, owner)
            product = await sent(AssetKind.PRODUCT, 60)
            overview = await fittings.overview(owner, campaign)
            assert overview is not None
            # The generated model is fitted with the uploaded garment.
            await fittings.select_model(owner, campaign, model.id, overview.inputs.revision)
            await assets.save_creative_input(owner, campaign, [product], product, 0)
            fitting, fitting_job = await fittings.request(owner, campaign, GATE)
            await finished(fitting_job)
            made = await fitting_of(fittings, owner, campaign, fitting.id)
            assert made.status is FittingStatus.GENERATED and made.result_asset_id is not None
            link = await assets.view(owner, made.result_asset_id, Rendition.PREVIEW)
            async with httpx.AsyncClient(timeout=30) as client:
                assert (await client.get(link.url)).status_code == 200
            assert await balance(wk, business) == 0
            for job_id in (model_job, fitting_job):
                assert [row[:5] for row in await usage(wk, business, job_id)] == [
                    ("image", "ok", 1, "fixture", FIXTURE_MODEL)]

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
