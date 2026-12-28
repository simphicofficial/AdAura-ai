"""Platform core on the Supabase Cloud test project (FR-119 to FR-138 foundations).

Runs only as the runtime roles. The credit and slot races use a fixed billing fixture
business that carries a sandbox test entitlement. Runtime roles cannot grant one, so an
operator runs this once per project after the first test run has projected the business:

    select adaura.grant_test_entitlement(
        (select id from adaura.businesses where clerk_org_id = 'org_fixture_billing_v1'),
        'sandbox_starter', 25, 3650, 'cloud race fixture');

Every race restores the fixture afterwards (holds released, slots returned).
"""

import asyncio
import os
from collections.abc import Awaitable, Callable, Iterator
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.clerk_directory import ClerkMembership
from adaura.adapters.credits import allocate_slot, release_slot, reserve_credits, settle_credits
from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.events import PostgresEventStore
from adaura.adapters.idempotency import PostgresIdempotencyStore
from adaura.adapters.jobs import finish_job, record_progress, start_job
from adaura.adapters.tenancy import (
    Member,
    business_transaction,
    project_membership,
    resolve_member,
)
from adaura.domain.billing.credits import InsufficientCredits, NoCapacity
from adaura.domain.billing.entitlements import EntitlementSource, SlotKind
from adaura.domain.campaigns.jobs import GAVE_UP_MESSAGE, JobStatus
from adaura.domain.idempotency import Decision
from adaura.settings import ApiSettings, WorkerSettings
from adaura.workers.scheduler import recover_job
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone

pytestmark = pytest.mark.integration

FIXTURE_ORG = "org_fixture_billing_v1"
FIXTURE_USER = "user_fixture_billing_v1"
RACERS = 20
LEASE = timedelta(seconds=12)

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


def run(urls: tuple[str, str], scenario: Scenario, t: Tenants | None = None) -> None:
    async def go() -> None:
        async with (
            AsyncConnectionPool(urls[0], min_size=1, max_size=RACERS + 2, open=False,
                                timeout=20) as api,
            AsyncConnectionPool(urls[1], min_size=1, max_size=RACERS + 2, open=False,
                                timeout=20) as worker,
        ):
            await scenario(api, worker, t)  # type: ignore[arg-type]

    asyncio.run(go(), loop_factory=asyncio.SelectorEventLoop)


async def member_of(pool: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with pool.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


async def billing_fixture(api: AsyncConnectionPool) -> UUID:
    """Project the fixed fixture business (idempotent) and return its ID; skip when the
    operator has not granted its test entitlement yet."""
    now = datetime.now(UTC)
    membership = ClerkMembership(
        clerk_membership_id="orgmem_fixture_billing_v1", clerk_org_id=FIXTURE_ORG,
        org_name="Billing race fixture", org_updated_at=now, clerk_user_id=FIXTURE_USER,
        email=None, display_name="Fixture", user_updated_at=now, role_key="org:owner",
        updated_at=now,
    )
    async with api.connection() as conn, conn.transaction():
        await project_membership(conn, membership)
    async with api.connection() as conn:
        member = await resolve_member(conn, FIXTURE_USER, FIXTURE_ORG)
    assert member is not None
    async with business_transaction(api, member.business_id) as conn:
        entitlement = await current_entitlement(conn)
    if entitlement.source is not EntitlementSource.OVERRIDE:
        pytest.skip(f"Grant the billing fixture its test entitlement (see module docstring); "
                    f"business {member.business_id}.")
    return member.business_id


async def balance(worker: AsyncConnectionPool, business: UUID) -> int:
    async with business_transaction(worker, business) as conn:
        cursor = await conn.execute(
            "select monthly_available + top_up_available from adaura.credit_balances"
            " where business_id = %s", (business,))
        row = await cursor.fetchone()
    return int(row[0]) if row else 0


def test_runtime_roles_cannot_write_the_ledger_or_usage(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        business = (await member_of(api, t, "a", "u1")).business_id
        for pool in (api, worker):
            for statement in (
                "insert into adaura.credit_ledger (business_id, bucket, entry_type, amount,"
                " source_key) values (%s, 'top_up', 'grant', 1000, 'forged')",
                "update adaura.quota_usage set campaign_slots_used = 0 where business_id = %s",
            ):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    async with business_transaction(pool, business) as conn:
                        await conn.execute(statement, (business,))

    run(urls, scenario, tenants)


def test_exactly_one_of_twenty_concurrent_reservations_wins_the_last_credit(
    urls: tuple[str, str]
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, _: object) -> None:
        business = await billing_fixture(api)
        run_id = uuid4().hex[:8]
        start = await balance(worker, business)
        assert start >= 2, "the fixture needs at least two credits"
        held = []
        for n in range(start - 1):
            async with business_transaction(worker, business) as conn:
                held.append(await reserve_credits(conn, f"race:{run_id}:fill:{n}", "plan.generate"))
        assert await balance(worker, business) == 1

        async def racer(n: int) -> object:
            try:
                async with business_transaction(worker, business) as conn:
                    return await reserve_credits(conn, f"race:{run_id}:{n}", "plan.generate")
            except InsufficientCredits:
                return None

        results = await asyncio.gather(*(racer(n) for n in range(RACERS)))
        winners = [r for r in results if r is not None]
        try:
            assert len(winners) == 1
            assert await balance(worker, business) == 0
            # A repeated key returns the existing hold instead of taking another credit.
            async with business_transaction(worker, business) as conn:
                again = await reserve_credits(conn, winners[0].operation_key,  # type: ignore[attr-defined]
                                              "plan.generate")
            assert again is not None and again.id == winners[0].id  # type: ignore[attr-defined]
        finally:
            for reservation in [*held, *winners]:
                async with business_transaction(worker, business) as conn:
                    await settle_credits(conn, reservation.id, 0)  # type: ignore[union-attr]
        assert await balance(worker, business) == start

    run(urls, scenario)


def test_exactly_one_of_twenty_concurrent_claims_wins_the_last_campaign_slot(
    urls: tuple[str, str]
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, _: object) -> None:
        business = await billing_fixture(api)
        async with business_transaction(worker, business) as conn:
            allowed = (await current_entitlement(conn)).campaign_slots
            cursor = await conn.execute(
                "select campaign_slots_used from adaura.quota_usage where business_id = %s",
                (business,))
            used_row = await cursor.fetchone()
        assert used_row is not None and used_row[0] == 0, "release fixture slots first"
        taken = 0
        try:
            for _ in range(allowed - 1):
                async with business_transaction(worker, business) as conn:
                    await allocate_slot(conn, SlotKind.CAMPAIGN)
                taken += 1

            async def racer() -> bool:
                try:
                    async with business_transaction(worker, business) as conn:
                        await allocate_slot(conn, SlotKind.CAMPAIGN)
                    return True
                except NoCapacity:
                    return False

            wins = sum(await asyncio.gather(*(racer() for _ in range(RACERS))))
            taken += wins
            assert wins == 1
        finally:
            for _ in range(taken):
                async with business_transaction(worker, business) as conn:
                    await release_slot(conn, SlotKind.CAMPAIGN)

    run(urls, scenario)


async def insert_job(worker: AsyncConnectionPool, business: UUID, max_attempts: int = 3) -> UUID:
    job_id = uuid4()
    async with business_transaction(worker, business) as conn:
        await conn.execute(
            "insert into adaura.jobs (id, business_id, kind, operation_key, pool, description,"
            " max_attempts, task_name, payload)"
            " values (%s, %s, 'test.lease', %s, 'batch', 'Lease test', %s, 'adaura.test.noop',"
            " %s)",
            (job_id, business, f"test.lease:{job_id}", max_attempts, Jsonb({})),
        )
    return job_id


def test_a_live_lease_blocks_redelivery_and_an_expired_one_is_reclaimed(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        business = (await member_of(api, t, "a", "u1")).business_id
        job_id = await insert_job(worker, business)
        async with business_transaction(worker, business) as conn:
            first = await start_job(conn, job_id, "w1", LEASE)
        async with business_transaction(worker, business) as conn:
            duplicate = await start_job(conn, job_id, "w2", LEASE)
        assert first is not None and duplicate is None

        # Longer than one pooled round trip, so the duplicate above meets a live lease.
        await asyncio.sleep(LEASE.total_seconds() + 1)
        async with business_transaction(worker, business) as conn:
            second = await start_job(conn, job_id, "w2", timedelta(minutes=1))
        assert second is not None and second.attempt == 2 and second.token != first.token

        async with business_transaction(worker, business) as conn:
            stale = await finish_job(conn, job_id, JobStatus.SUCCEEDED, None, token=first.token)
        async with business_transaction(worker, business) as conn:
            owner = await finish_job(conn, job_id, JobStatus.SUCCEEDED, None, token=second.token)
        assert not stale and owner

    run(urls, scenario, tenants)


def test_work_whose_worker_died_on_its_last_attempt_is_told_and_kept(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        member = await member_of(api, t, "a", "u1")
        job_id = await insert_job(worker, member.business_id, max_attempts=1)
        async with business_transaction(worker, member.business_id) as conn:
            await conn.execute("update adaura.jobs set user_message = 'We will try again.'"
                               " where id = %s", (job_id,))
            assert await start_job(conn, job_id, "w1", timedelta(0)) is not None
        assert await recover_job(worker, member.business_id, job_id, "g1") == "failed"
        assert await recover_job(worker, member.business_id, job_id, "g2") == "skipped"
        async with business_transaction(worker, member.business_id) as conn:
            cursor = await conn.execute(
                "select reason_code, attempts from adaura.dead_letters where job_id = %s",
                (job_id,))
            assert await cursor.fetchall() == [("attempts_exhausted", 1)]
            cursor = await conn.execute(
                "select user_message from adaura.jobs where id = %s", (job_id,))
            assert await cursor.fetchone() == (GAVE_UP_MESSAGE,)

    run(urls, scenario, tenants)


def test_an_undeliverable_outbox_row_is_dead_lettered_once(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        business = (await member_of(api, t, "a", "u1")).business_id
        row_id = uuid4()
        async with business_transaction(worker, business) as conn:
            await conn.execute(
                "insert into adaura.outbox (id, business_id, operation_key, pool, task_name,"
                " payload) values (%s, %s, %s, 'batch', 'adaura.test.unknown', %s)",
                (row_id, business, f"test.dlq:{row_id}", Jsonb({})),
            )
        async with worker.connection() as conn, conn.transaction():
            cursor = await conn.execute(
                "select adaura.outbox_send_failed(%s, 'unknown_task', 'no consumer')", (row_id,))
            first = await cursor.fetchone()
            cursor = await conn.execute(
                "select adaura.outbox_send_failed(%s, 'unknown_task', 'no consumer')", (row_id,))
            second = await cursor.fetchone()
        # The second report finds the row already dead-lettered and records nothing.
        assert first == (True,) and second == (False,)
        async with business_transaction(worker, business) as conn:
            cursor = await conn.execute(
                "select reason_code, task_name from adaura.dead_letters where outbox_id = %s",
                (row_id,))
            letters = await cursor.fetchall()
        assert letters == [("unknown_task", "adaura.test.unknown")]
        other = (await member_of(api, t, "b", "u4")).business_id
        async with business_transaction(worker, other) as conn:
            cursor = await conn.execute(
                "select count(*) from adaura.dead_letters where outbox_id = %s", (row_id,))
            assert await cursor.fetchone() == (0,)

    run(urls, scenario, tenants)


def test_idempotency_keys_replay_conflict_and_free_on_abandon(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        store = PostgresIdempotencyStore(api)
        owner = await member_of(api, t, "a", "u1")
        key = f"key-{uuid4().hex}"
        first = await store.begin(owner, "test.command", key, "hash-1")
        assert first.decision is Decision.RUN and first.record_id is not None
        assert (await store.begin(owner, "test.command", key, "hash-1")).decision is (
            Decision.IN_PROGRESS)
        await store.complete(owner, first.record_id, 201, {"id": "x"})
        replay = await store.begin(owner, "test.command", key, "hash-1")
        assert replay.decision is Decision.REPLAY and replay.body == {"id": "x"}
        assert (await store.begin(owner, "test.command", key, "hash-2")).decision is (
            Decision.CONFLICT)

        # The same key in another business or for another user is independent.
        other = await member_of(api, t, "b", "u4")
        assert (await store.begin(other, "test.command", key, "hash-9")).decision is Decision.RUN

        freed_key = f"key-{uuid4().hex}"
        held = await store.begin(owner, "test.command", freed_key, "hash-1")
        assert held.record_id is not None
        await store.abandon(owner, held.record_id)
        assert (await store.begin(owner, "test.command", freed_key, "hash-1")).decision is (
            Decision.RUN)

    run(urls, scenario, tenants)


def test_progress_events_replay_only_within_the_business(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    async def scenario(api: AsyncConnectionPool, worker: AsyncConnectionPool, t: Tenants) -> None:
        viewer_a = await member_of(api, t, "a", "u3")
        owner_b = await member_of(api, t, "b", "u4")
        events = PostgresEventStore(api)
        start_a = await events.last_sequence(viewer_a)
        start_b = await events.last_sequence(owner_b)
        job_a = await insert_job(worker, viewer_a.business_id)
        async with business_transaction(worker, viewer_a.business_id) as conn:
            await record_progress(conn, job_a, "test.step", message="only A")
        seen_a = await events.after(viewer_a, start_a, 100)
        seen_b = await events.after(owner_b, start_b, 100)
        assert [e.message for e in seen_a] == ["only A"]
        assert seen_b == []
        assert await events.last_sequence(viewer_a) == seen_a[-1].sequence
        async with business_transaction(worker, viewer_a.business_id) as conn:  # leave no work
            claim = await start_job(conn, job_a, "test", timedelta(minutes=1))
            assert claim is not None
            await finish_job(conn, job_a, JobStatus.SUCCEEDED, None, token=claim.token)

    run(urls, scenario, tenants)
