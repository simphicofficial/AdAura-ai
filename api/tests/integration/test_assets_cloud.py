"""Product image uploads and creative inputs on the Supabase Cloud test project (FR-040, D32).

Runs as the runtime roles against real Supabase Storage. Needs the ``creative_assets``
migration applied and ``ADAURA_SUPABASE_URL`` / ``ADAURA_SUPABASE_SECRET_KEY`` set. Every file
a test stores is deleted again at the end.
"""

import asyncio
import io
import os
import subprocess
import sys
import time
from collections.abc import Awaitable, Callable, Iterator
from decimal import Decimal
from uuid import UUID, uuid4

import httpx
import psycopg
import pytest
from PIL import Image
from psycopg_pool import AsyncConnectionPool
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis import Redis

from adaura.adapters.assets import (
    PostgresAssetStore,
    forget_upload,
    mark_swept,
    stale_uploads,
)
from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.storage import ObjectMissing, SupabaseStorage, make_storage
from adaura.adapters.tenancy import Member, business_transaction, resolve_member, tenant_transaction
from adaura.domain.brand.rules import plan_save
from adaura.domain.campaigns.campaigns import CampaignInputs, Objective, PresentationMode
from adaura.domain.campaigns.jobs import JobStatus
from adaura.domain.creative.assets import (
    AssetRefused,
    AssetStatus,
    ContentType,
    RejectionReason,
    Rendition,
    object_key,
)
from adaura.settings import ApiSettings, WorkerSettings
from adaura.workers.assets import validate_upload
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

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


class OpsSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ADAURA_", env_file=".env", extra="ignore")
    test_ops_database_url: SecretStr | None = None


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


Scenario = Callable[[AsyncConnectionPool, AsyncConnectionPool, SupabaseStorage, Tenants],
                    Awaitable[None]]


def run(urls: tuple[str, str], scenario: Scenario, t: Tenants) -> None:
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
    """Delete every file the test businesses stored."""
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


def png(width: int = 900, height: int = 1200) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (180, 30, 90)).save(buffer, format="PNG")
    return buffer.getvalue()


def jpeg_with_gps() -> bytes:
    exif = Image.Exif()
    exif[0x0112] = 6
    exif[0x010F] = "CameraCo"
    exif[0x8825] = {1: "N", 2: (33.0, 41.0, 0.0), 3: "E", 4: (73.0, 2.0, 0.0)}
    buffer = io.BytesIO()
    Image.new("RGB", (1400, 900), (20, 90, 160)).save(buffer, format="JPEG", exif=exif.tobytes())
    return buffer.getvalue()


async def browser_put(url: str, data: bytes, content_type: str, **headers: str) -> int:
    """What the browser does: one request to the signed link, with no API key."""
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.put(url, content=data,
                                    headers={"content-type": content_type, **headers})
    return response.status_code


async def uploaded(store: PostgresAssetStore, member: Member, data: bytes | None,
                   content_type: str = "image/png") -> tuple[UUID, UUID]:
    """Start, optionally send, and complete an upload. Returns (asset, job)."""
    ticket = await store.create_intent(member, content_type, len(data) if data else 1000)
    if data is not None:
        assert await browser_put(ticket.upload_url, data, content_type) == 200
    done = await store.complete(member, ticket.asset.id)
    assert done.job_id is not None and done.status is AssetStatus.PENDING
    return done.id, done.job_id


async def checked(worker: AsyncConnectionPool, storage: SupabaseStorage, member: Member,
                  asset_id: UUID, job_id: UUID) -> str:
    return await validate_upload(worker, storage, ImageChecker(1), member.business_id, job_id,
                                 asset_id)


def test_an_upload_is_checked_served_and_isolated(urls: tuple[str, str], tenants: Tenants) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        store = PostgresAssetStore(api, storage)
        owner_a = await member_of(api, t, "a", "u1")
        viewer_a = await member_of(api, t, "a", "u3")
        owner_b = await member_of(api, t, "b", "u4")
        original = jpeg_with_gps()

        ticket = await store.create_intent(owner_a, "image/jpeg", len(original))
        asset_id = ticket.asset.id
        assert ticket.asset.status is AssetStatus.PENDING
        key = object_key(owner_a.business_id, asset_id, Rendition.ORIGINAL, ContentType.JPEG)
        assert f"/{key}?token=" in ticket.upload_url

        # A wrong content type is refused by the bucket; the real upload then succeeds once.
        assert await browser_put(ticket.upload_url, b"GIF89a", "image/gif") != 200
        assert await browser_put(ticket.upload_url, original, "image/jpeg") == 200
        assert await browser_put(ticket.upload_url, png(), "image/jpeg") != 200
        assert await browser_put(ticket.upload_url, png(), "image/jpeg",
                                 **{"x-upsert": "true"}) != 200
        assert await storage.download(key, 10_000_000) == original

        # Business B cannot see, complete or view it, and its own list is empty.
        assert await store.get(owner_b, asset_id) is None
        assert await store.recent(owner_b, None, 50) == []
        for call in (store.complete(owner_b, asset_id),
                     store.view(owner_b, asset_id, Rendition.PREVIEW)):
            with pytest.raises(AssetRefused) as refused:
                await call
            assert refused.value.code == "not_found"

        pending = await store.complete(owner_a, asset_id)
        assert pending.job_id is not None
        with pytest.raises(AssetRefused) as used:
            await store.complete(owner_a, asset_id)
        assert used.value.code == "upload_used"
        with pytest.raises(AssetRefused) as not_ready:
            await store.view(owner_a, asset_id, Rendition.PREVIEW)
        assert not_ready.value.code == "asset_not_ready"

        # The API role cannot decide an asset, delete it, or reuse an intent.
        async with tenant_transaction(api, owner_a) as conn:
            for statement in (
                "update adaura.assets set status = 'ready'",
                "update adaura.assets set clean_key = original_key",
                "delete from adaura.assets",
                "delete from adaura.upload_intents",
            ):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    async with conn.transaction():
                        await conn.execute(statement)
            with pytest.raises(psycopg.errors.Error) as reused:
                async with conn.transaction():
                    await conn.execute("update adaura.upload_intents set used_at = now()")
            assert reused.value.sqlstate == "AD006"
        # The worker cannot create an asset.
        async with business_transaction(worker, owner_a.business_id) as conn:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                async with conn.transaction():
                    await conn.execute(
                        "insert into adaura.assets (id, business_id, kind,"
                        " declared_content_type, declared_bytes, original_key)"
                        " values (%s, %s, 'product', 'image/png', 1, 'x')",
                        (uuid4(), owner_a.business_id))

        assert await checked(worker, storage, owner_a, asset_id, pending.job_id) == "ready"
        assert await checked(worker, storage, owner_a, asset_id, pending.job_id) == "duplicate"
        ready = await store.get(owner_a, asset_id)
        assert ready is not None and ready.status is AssetStatus.READY
        # The EXIF orientation was applied: the stored copy is upright.
        assert (ready.width, ready.height) == (900, 1400)
        assert ready.content_type is ContentType.JPEG and ready.checked_at is not None
        job = await PostgresJobStore(api).get(owner_a, pending.job_id)
        assert job is not None and job.status is JobStatus.SUCCEEDED
        assert await PostgresJobStore(api).get(owner_b, pending.job_id) is None

        # A viewer of the same business may look; the link serves the stripped copy.
        async with httpx.AsyncClient(timeout=30) as client:
            for rendition, longest in ((Rendition.PREVIEW, 1024), (Rendition.CLEAN, 1400)):
                link = await store.view(viewer_a, asset_id, rendition)
                assert link.expires_in == 300
                served = await client.get(link.url)
                assert served.status_code == 200
                assert served.headers["content-type"] == "image/jpeg"
                assert b"CameraCo" not in served.content and b"Exif" not in served.content
                image = Image.open(io.BytesIO(served.content))
                assert max(image.size) == longest and len(image.getexif()) == 0
            # Without a signed link or key, nothing in the bucket can be read or listed.
            base = f"{WorkerSettings().supabase_url}/storage/v1/object"
            clean = object_key(owner_a.business_id, asset_id, Rendition.CLEAN, ContentType.JPEG)
            for url in (f"{base}/adaura-private/{clean}", f"{base}/public/adaura-private/{clean}",
                        f"{base}/sign/adaura-private/{clean}?token=forged"):
                assert (await client.get(url)).status_code in (400, 401, 403, 404)
            listed = await client.post(f"{base}/list/adaura-private", json={"prefix": "b/"})
            assert listed.status_code in (400, 401, 403)
        with pytest.raises(AssetRefused) as original_view:
            await store.view(owner_a, asset_id, Rendition.ORIGINAL)
        assert original_view.value.code == "not_found"

        # A decided asset cannot be decided again, even by the worker.
        async with business_transaction(worker, owner_a.business_id) as conn:
            for statement in (
                "update adaura.assets set status = 'rejected', rejection_reason = 'corrupt',"
                " clean_key = null, preview_key = null",
                "update adaura.assets set sha256 = repeat('0', 64)",
            ):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    async with conn.transaction():
                        await conn.execute(statement)

    run(urls, scenario, tenants)


def test_bad_uploads_are_rejected_with_a_reason_and_removed(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        store = PostgresAssetStore(api, storage)
        owner = await member_of(api, t, "a", "u1")
        jobs = PostgresJobStore(api)
        cases: list[tuple[bytes | None, RejectionReason]] = [
            (b"GIF89a" + b"\x00" * 64, RejectionReason.UNSUPPORTED_TYPE),   # GIF sent as PNG
            (jpeg_with_gps(), RejectionReason.UNSUPPORTED_TYPE),            # JPEG sent as PNG
            (png(599, 900), RejectionReason.TOO_SMALL),
            (b"\x89PNG\r\n\x1a\n" + b"junk" * 40, RejectionReason.CORRUPT),
            (None, RejectionReason.MISSING_UPLOAD),
        ]
        for data, reason in cases:
            asset_id, job_id = await uploaded(store, owner, data)
            assert await checked(worker, storage, owner, asset_id, job_id) == reason.value
            asset = await store.get(owner, asset_id)
            assert asset is not None and asset.status is AssetStatus.REJECTED
            assert asset.rejection_reason is reason and asset.content_type is None
            job = await jobs.get(owner, job_id)
            assert job is not None and job.status is JobStatus.FAILED and job.user_message
            key = object_key(owner.business_id, asset_id, Rendition.ORIGINAL, ContentType.PNG)
            with pytest.raises(ObjectMissing):
                await storage.download(key, 100)
            with pytest.raises(AssetRefused) as refused:
                await store.view(owner, asset_id, Rendition.PREVIEW)
            assert refused.value.code == "asset_not_ready"

        for content_type, size, code in (("image/gif", 10, "unsupported_type"),
                                         ("image/png", 0, "too_large"),
                                         ("image/png", 10 * 1024 * 1024 + 1, "too_large")):
            with pytest.raises(AssetRefused) as early:
                await store.create_intent(owner, content_type, size)
            assert early.value.code == code

        rejected = await store.recent(owner, AssetStatus.REJECTED, 50)
        assert len(rejected) == len(cases) and await store.recent(owner, AssetStatus.READY, 5) == []

        # The sweep's worker functions: only old rows are listed; a pending upload can be
        # forgotten and a rejected one marked, each inside its own business.
        assert all(row.business_id != owner.business_id
                   for row in await stale_uploads(worker, 500))
        abandoned = await store.create_intent(owner, "image/png", 1000)
        async with business_transaction(worker, owner.business_id) as conn:
            await forget_upload(conn, abandoned.asset.id)
            await mark_swept(conn, rejected[0].id)
        assert await store.get(owner, abandoned.asset.id) is None
        async with business_transaction(worker, owner.business_id) as conn:
            cursor = await conn.execute(
                "select count(*) filter (where swept_at is not null),"
                " (select count(*) from adaura.upload_intents where asset_id = %s)"
                " from adaura.assets", (abandoned.asset.id,))
            assert await cursor.fetchone() == (1, 0)
        async with tenant_transaction(api, owner) as conn:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                await conn.execute("select * from adaura.stale_uploads(10)")

    run(urls, scenario, tenants)


def test_a_creative_input_takes_only_the_business_own_ready_images(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    ops = OpsSettings().test_ops_database_url
    if ops is None:
        pytest.skip("Set ADAURA_TEST_OPS_DATABASE_URL to grant test businesses a plan.")

    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        store = PostgresAssetStore(api, storage)
        owner_a = await member_of(api, t, "a", "u1")
        editor_a = await member_of(api, t, "a", "u2")
        owner_b = await member_of(api, t, "b", "u4")
        with psycopg.connect(ops.get_secret_value(), autocommit=True) as conn:
            conn.execute("select adaura.grant_test_entitlement(%s, 'sandbox_starter', 5, 1, %s)",
                         (owner_a.business_id, "P3.1 assets cloud test"))
        brand = PostgresBrandStore(api)
        current = await brand.get(owner_a)
        await brand.save(owner_a, plan_save(current, BRAND, "finish", current.revision, None,
                                            owner_a.role), current.revision)
        campaign = (await PostgresCampaignStore(api).create(owner_a, CampaignInputs(
            "Winter launch", Objective.SALES, "Wool shawl", None,
            PresentationMode.PRODUCT_ONLY))).id

        ready: list[UUID] = []
        for _ in range(2):
            asset_id, job_id = await uploaded(store, owner_a, png())
            assert await checked(worker, storage, owner_a, asset_id, job_id) == "ready"
            ready.append(asset_id)
        pending = (await store.create_intent(owner_a, "image/png", 1000)).asset.id
        foreign, foreign_job = await uploaded(store, owner_b, png())
        assert await checked(worker, storage, owner_b, foreign, foreign_job) == "ready"

        empty = await store.creative_input(owner_a, campaign)
        assert empty.revision == 0 and empty.images == ()
        for member, target in ((owner_b, campaign), (owner_a, uuid4())):
            with pytest.raises(AssetRefused) as missing:
                await store.creative_input(member, target)
            assert missing.value.code == "not_found"

        for ids, primary, code in (
            ([ready[0], foreign], ready[0], "not_found"),
            ([ready[0], pending], ready[0], "asset_not_ready"),
            ([ready[0], ready[0]], ready[0], "invalid_images"),
            ([ready[0]], ready[1], "invalid_primary"),
        ):
            with pytest.raises(AssetRefused) as refused:
                await store.save_creative_input(owner_a, campaign, ids, primary, 0)
            assert refused.value.code == code
        with pytest.raises(AssetRefused) as other_business:
            await store.save_creative_input(owner_b, campaign, [foreign], foreign, 0)
        assert other_business.value.code == "not_found"

        saved = await store.save_creative_input(owner_a, campaign, [ready[1], ready[0]],
                                                ready[0], 0)
        assert saved.revision == 1 and saved.primary == ready[0]
        assert [(i.asset_id, i.position) for i in saved.images] == [(ready[1], 1), (ready[0], 2)]
        with pytest.raises(AssetRefused) as stale:
            await store.save_creative_input(editor_a, campaign, [ready[0]], ready[0], 0)
        assert stale.value.code == "stale_revision"
        replaced = await store.save_creative_input(editor_a, campaign, [ready[0]], ready[0], 1)
        assert replaced.revision == 2 and len(replaced.images) == 1
        assert (await store.creative_input(owner_a, campaign)) == replaced

        # The database's own rules hold when the store's checks are bypassed.
        async def direct(statement: str, *values: object) -> str | None:
            try:
                async with tenant_transaction(api, owner_a) as conn:
                    await conn.execute(
                        "update adaura.campaign_creative_inputs set updated_at = now()"
                        " where campaign_id = %s", (campaign,))
                    await conn.execute(statement, values)
            except psycopg.errors.Error as error:
                return error.sqlstate
            return None

        insert = ("insert into adaura.campaign_creative_input_images"
                  " (business_id, campaign_id, asset_id, position, is_primary)"
                  " values (%s, %s, %s, %s, %s)")
        business = owner_a.business_id
        assert await direct(insert, business, campaign, pending, 2, False) == "23514"
        assert await direct(insert, business, campaign, foreign, 2, False) in ("23514", "23503")
        assert await direct(insert, business, campaign, ready[1], 2, True) == "23505"
        assert await direct("delete from adaura.campaign_creative_input_images"
                            " where campaign_id = %s", campaign) == "23514"
        assert await direct("update adaura.campaign_creative_inputs set revision = 99"
                            " where campaign_id = %s", campaign) == "42501"
        assert (await store.creative_input(owner_a, campaign)).revision == 2

    run(urls, scenario, tenants)


def test_the_queue_delivers_an_image_check_to_the_interactive_worker(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    """The whole path with real processes: the API commits the job and its outbox row, the
    scheduler relays it to Redis, and the interactive worker checks the file."""
    prefix = f"adaura-test-{uuid4()}"
    env = {**os.environ, "ADAURA_QUEUE_PREFIX": prefix}
    processes = [
        subprocess.Popen([sys.executable, "-m", "adaura.workers.run", "interactive"], env=env),
        subprocess.Popen([sys.executable, "-m", "adaura.workers.scheduler"], env=env),
    ]
    try:

        async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool,
                           storage: SupabaseStorage, t: Tenants) -> None:
            store = PostgresAssetStore(api, storage)
            owner = await member_of(api, t, "a", "u1")
            asset_id, job_id = await uploaded(store, owner, png())
            jobs = PostgresJobStore(api)
            deadline = time.monotonic() + 120
            job = None
            while time.monotonic() < deadline:
                job = await jobs.get(owner, job_id)
                if job is not None and job.status in (JobStatus.SUCCEEDED, JobStatus.FAILED):
                    break
                await asyncio.sleep(1)
            assert job is not None and job.status is JobStatus.SUCCEEDED and job.attempt == 1
            ready = await store.get(owner, asset_id)
            assert ready is not None and ready.status is AssetStatus.READY
            assert (ready.width, ready.height) == (900, 1200)
            link = await store.view(owner, asset_id, Rendition.PREVIEW)
            async with httpx.AsyncClient(timeout=30) as client:
                assert (await client.get(link.url)).status_code == 200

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
