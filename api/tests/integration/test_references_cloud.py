"""Competitor references on the Supabase Cloud test project (FR-018, FR-021 to FR-023).

Needs the ``brand_references`` and ``reference_too_little_text`` migrations applied, and
network access to iana.org (a page worth reading) and example.com (a page with too little text).
"""

import asyncio
import os
import subprocess
import sys
import time
from collections.abc import Awaitable, Callable, Iterator
from uuid import uuid4

import psycopg
import pytest
from psycopg_pool import AsyncConnectionPool
from redis import Redis

from adaura.adapters.brand_context import PostgresBrandContextReader
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.public_web import PublicWebFetcher
from adaura.adapters.references import PostgresReferenceStore
from adaura.adapters.tenancy import Member, business_transaction, resolve_member, tenant_transaction
from adaura.domain.brand.references import FailureReason, ReferenceRefused, ReferenceStatus
from adaura.domain.campaigns.jobs import JobStatus
from adaura.settings import ApiSettings, WorkerSettings
from adaura.workers.retrieval import retrieve_reference
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

pytestmark = pytest.mark.integration

PAGE = "https://www.iana.org/help/example-domains"
THIN_PAGE = "https://example.com/"

Scenario = Callable[[AsyncConnectionPool, AsyncConnectionPool, Tenants], Awaitable[None]]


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


def run(urls: tuple[str, str], scenario: Scenario, t: Tenants) -> None:
    async def go() -> None:
        async with (
            AsyncConnectionPool(urls[0], min_size=1, max_size=4, open=False, timeout=10) as api,
            AsyncConnectionPool(urls[1], min_size=1, max_size=4, open=False, timeout=10) as worker,
        ):
            await scenario(api, worker, t)

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


async def member_of(pool: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with pool.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


def test_references_are_isolated_limited_and_documents_append_only(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        store = PostgresReferenceStore(api)
        owner_a = await member_of(api, t, "a", "u1")
        owner_b = await member_of(api, t, "b", "u4")
        viewer_a = await member_of(api, t, "a", "u3")

        assert await store.replace(owner_a, []) == []
        sites = await store.replace(owner_a, ["a.example.com", "b.example.com", "c.example.com"])
        assert [s.position for s in sites] == [1, 2, 3]
        assert all(s.status is ReferenceStatus.PENDING and s.last_job_id for s in sites)

        with pytest.raises(ReferenceRefused) as too_many:
            await store.replace(
                owner_a, ["a.example.com", "b.example.com", "c.example.com", "d.example.com"]
            )
        assert too_many.value.code == "too_many"
        with pytest.raises(ReferenceRefused) as forbidden:
            await store.replace(viewer_a, ["a.example.com"])
        assert forbidden.value.code == "forbidden"

        # The database itself refuses a fourth current reference.
        with pytest.raises(psycopg.errors.IntegrityError):
            async with tenant_transaction(api, owner_a) as conn:
                await conn.execute(
                    "insert into adaura.reference_sites (business_id, url, position)"
                    " values (%s, 'https://d.example.com/', 3)",
                    (owner_a.business_id,),
                )

        # Each new site committed a job and its outbox row with the save.
        async with business_transaction(worker, owner_a.business_id) as conn:
            cursor = await conn.execute(
                "select count(*) from adaura.jobs where business_id = %s"
                " and kind = 'brand.retrieve_reference'",
                (owner_a.business_id,),
            )
            assert await cursor.fetchone() == (3,)

        assert await store.current(owner_b) == []
        jobs = PostgresJobStore(api)
        assert await jobs.get(owner_b, sites[0].last_job_id) is None  # type: ignore[arg-type]
        async with tenant_transaction(api, owner_b) as conn:
            cursor = await conn.execute("select count(*) from adaura.reference_sites")
            assert await cursor.fetchone() == (0,)

        kept = await store.replace(owner_a, ["b.example.com"])
        assert [s.url for s in kept] == ["https://b.example.com/"]

        for pool in (api, worker):
            async with business_transaction(pool, owner_a.business_id) as conn:
                for statement in (
                    "update adaura.reference_documents set title = 'x'",
                    "delete from adaura.reference_documents",
                ):
                    with pytest.raises(psycopg.errors.InsufficientPrivilege):
                        async with conn.transaction():
                            await conn.execute(statement)

    run(urls, scenario, tenants)


def test_retrieval_records_text_or_a_reason_and_context_skips_failures(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        store = PostgresReferenceStore(api)
        owner = await member_of(api, t, "a", "u1")
        sites = await store.replace(owner, [PAGE, "https://unreachable.invalid/", THIN_PAGE])
        fetcher = PublicWebFetcher()
        outcomes = [
            await retrieve_reference(
                worker,
                fetcher,
                owner.business_id,
                site.last_job_id,
                site.id,  # type: ignore[arg-type]
            )
            for site in sites
        ]
        assert outcomes == ["ready", FailureReason.UNREACHABLE.value,
                            FailureReason.TOO_LITTLE_TEXT.value]

        # A replayed message has no second effect.
        replay = await retrieve_reference(
            worker,
            fetcher,
            owner.business_id,
            sites[0].last_job_id,
            sites[0].id,  # type: ignore[arg-type]
        )
        assert replay == "duplicate"

        current = {s.url: s for s in await store.current(owner)}
        ready, failed = current[PAGE], current["https://unreachable.invalid/"]
        assert ready.status is ReferenceStatus.READY and ready.excerpt
        assert failed.failure_reason is FailureReason.UNREACHABLE
        assert current[THIN_PAGE].failure_reason is FailureReason.TOO_LITTLE_TEXT

        jobs = PostgresJobStore(api)
        done = await jobs.get(owner, ready.last_job_id)  # type: ignore[arg-type]
        lost = await jobs.get(owner, failed.last_job_id)  # type: ignore[arg-type]
        assert done is not None and done.status is JobStatus.SUCCEEDED and done.attempt == 1
        assert lost is not None and lost.status is JobStatus.FAILED and lost.user_message

        context = await PostgresBrandContextReader(worker).load(owner.business_id)
        assert context.version == 0
        assert [r.url for r in context.references] == [PAGE]
        assert context.references[0].untrusted

        retried = await store.retry(owner, failed.id)
        assert (
            retried.status is ReferenceStatus.PENDING and retried.last_job_id != failed.last_job_id
        )

    run(urls, scenario, tenants)


def test_relay_and_batch_worker_deliver_a_retrieval_through_redis(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    prefix = f"adaura-test-{uuid4()}"
    env = {**os.environ, "ADAURA_QUEUE_PREFIX": prefix}
    processes = [
        subprocess.Popen([sys.executable, "-m", "adaura.workers.run", "batch"], env=env),
        subprocess.Popen([sys.executable, "-m", "adaura.workers.scheduler"], env=env),
    ]
    try:

        async def scenario(
            api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants
        ) -> None:
            owner = await member_of(api, t, "a", "u1")
            [site] = await PostgresReferenceStore(api).replace(owner, [PAGE])
            jobs = PostgresJobStore(api)
            deadline = time.monotonic() + 90
            while time.monotonic() < deadline:
                job = await jobs.get(owner, site.last_job_id)  # type: ignore[arg-type]
                if job is not None and job.status in (JobStatus.SUCCEEDED, JobStatus.FAILED):
                    break
                await asyncio.sleep(1)
            assert job is not None and job.status is JobStatus.SUCCEEDED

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
