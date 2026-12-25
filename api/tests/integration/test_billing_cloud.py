"""Paddle billing on the Supabase Cloud test project, as the runtime roles (FR-129 to FR-138, D52).

The API role opens the checkout and saves events; the worker role applies them through the
definer functions. Paddle itself is the in-memory fake: this proves the SQL keeps the rules the
unit tests check against fakes (one grant per Paddle ID, newer snapshots only, read-only on a
failed renewal, refunds never below zero, and tenant isolation of checkout records). It also
spends credits through reserve_credits and settle_credits with no AI provider, so the billing
rules are proven without image generation: monthly first, top-up after, and monthly credits
ending with the plan (owner decision of 22 December 2026). Switching plans: an upgrade adds the
share of the month left, and a downgrade waits for the renewal (owner decision of 25 December).
"""

import asyncio
import os
from collections.abc import AsyncIterator, Awaitable, Callable, Coroutine, Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.billing_accounts import PostgresBillingStore
from adaura.adapters.billing_events import PostgresBillingEvents, PostgresPaddleInbox
from adaura.adapters.credits import Reservation, reserve_credits, settle_credits
from adaura.adapters.entitlements import PostgresEntitlementStore, current_entitlement
from adaura.adapters.quotes import read_rates
from adaura.adapters.tenancy import Member, business_transaction, resolve_member
from adaura.domain.billing.entitlements import Entitlement, WriteMode
from adaura.settings import ApiSettings, WorkerSettings
from adaura.workers.billing import process_event
from tests.fixtures import paddle_payloads as p
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone
from tests.unit.billing_fakes import FakePaddle

pytestmark = pytest.mark.integration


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


async def owner(api: AsyncConnectionPool, t: Tenants, business: str, person: str) -> Member:
    async with api.connection() as conn:
        found = await resolve_member(conn, t.user(person), t.org(business))
    assert found is not None
    return found


async def credits(worker: AsyncConnectionPool, business: UUID) -> tuple[int, int]:
    async with business_transaction(worker, business) as conn:
        row = await (
            await conn.execute(
                "select monthly_available, top_up_available from adaura.credit_balances"
                " where business_id = %s",
                (business,),
            )
        ).fetchone()
    return (int(row[0]), int(row[1])) if row else (0, 0)


async def inbox_id(worker: AsyncConnectionPool, event_id: str) -> UUID:
    async with worker.connection() as conn:
        row = await (
            await conn.execute(
                "select id from adaura.inbox_events where provider = 'paddle'"
                " and provider_event_id = %s",
                (event_id,),
            )
        ).fetchone()
    assert row is not None
    return UUID(str(row[0]))


def iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


# A paid period that is open now, so upgrades during it are granted.
NOW = datetime.now(UTC)
STARTS, ENDS = iso(NOW - timedelta(days=1)), iso(NOW + timedelta(days=29))


@dataclass
class Billing:
    """One tenant's billing on the cloud project: the API role saves Paddle events, the worker
    role applies them, and Paddle is the in-memory fake."""

    api: AsyncConnectionPool
    worker: AsyncConnectionPool
    member: Member
    store: PostgresBillingStore
    inbox: PostgresPaddleInbox
    events: PostgresBillingEvents
    paddle: FakePaddle
    suffix: str
    deliver: Callable[[str, str, dict[str, Any]], Awaitable[str]]

    async def subscribe(self, sub: str, txn: str, code: str, starts_at: str = STARTS,
                        ends_at: str = ENDS) -> None:
        """Checkout, readback and the paid transaction: one period with the plan's credits,
        open now unless other dates are given."""
        plan = next(item for item in await self.store.catalog() if item.code == code)
        session = await self.store.open_session(self.member, plan)
        await self.store.attach_transaction(self.member, session, txn)
        data = p.custom(self.member.business_id, session)
        self.paddle.subscriptions[sub] = p.subscription(
            sub,
            price=plan.paddle_price_id,
            custom_data=data,
            updated_at=iso(NOW),
            starts_at=starts_at,
            ends_at=ends_at,
        )
        paid = p.transaction(
            txn,
            sub_id=sub,
            price=plan.paddle_price_id,
            custom_data=data,
            starts_at=starts_at,
            ends_at=ends_at,
        )
        assert await self.deliver(f"{txn}-paid", "transaction.completed", paid) == "applied"

    async def top_up(self, txn: str) -> None:
        plan = next(item for item in await self.store.catalog() if item.code == "sandbox_top_up_50")
        session = await self.store.open_session(self.member, plan)
        await self.store.attach_transaction(self.member, session, txn)
        bought = p.transaction(
            txn,
            sub_id=None,
            price=plan.paddle_price_id,
            custom_data=p.custom(self.member.business_id, session),
        )
        assert await self.deliver(f"{txn}-paid", "transaction.completed", bought) == "applied"

    async def change(
        self, sub: str, minutes: int, kind: str = "subscription.updated", **fields: Any
    ) -> str:
        """Paddle reports a newer state of the subscription ``minutes`` after it began."""
        self.paddle.subscriptions[sub].update(
            updated_at=iso(NOW + timedelta(minutes=minutes)), **fields
        )
        return await self.deliver(f"{sub}-{minutes}", kind, p.subscription(sub))

    async def move_to(self, sub: str, code: str, minutes: int) -> str:
        """Paddle reports the subscription on another plan, ``minutes`` after it began."""
        price = next(i.paddle_price_id for i in await self.store.catalog() if i.code == code)
        return await self.change(sub, minutes, items=p.subscription(price=price)["items"])

    async def renew(self, sub: str, txn: str) -> str:
        """The next month is paid, at whatever plan Paddle has now."""
        paid = p.transaction(txn, origin="subscription_recurring", sub_id=sub,
                             starts_at=ENDS, ends_at=iso(NOW + timedelta(days=59)))
        return await self.deliver(f"{txn}-paid", "transaction.completed", paid)

    async def entitlement(self) -> Entitlement:
        async with business_transaction(self.api, self.member.business_id) as conn:
            return await current_entitlement(conn)

    async def upgrade_credits(self, before: str, after: str, at: datetime) -> int:
        async with business_transaction(self.api, self.member.business_id) as conn:
            row = await (await conn.execute(
                "select adaura.upgrade_credits(f.id, t.id, %s::timestamptz,"
                " %s::timestamptz, %s)"
                " from adaura.plan_catalog f, adaura.plan_catalog t"
                " where f.active and t.active and f.code = %s and t.code = %s",
                (STARTS, ENDS, at, before, after))).fetchone()
        assert row is not None
        return int(row[0])

    async def credits(self) -> tuple[int, int]:
        return await credits(self.worker, self.member.business_id)

    async def reserve(self, key: str, operation: str) -> Reservation:
        async with business_transaction(self.worker, self.member.business_id) as conn:
            held = await reserve_credits(conn, f"{self.suffix}:{key}", operation)
        assert held is not None
        return held

    async def settle(self, held: Reservation, charge: int) -> Reservation:
        async with business_transaction(self.worker, self.member.business_id) as conn:
            return await settle_credits(conn, held.id, charge)

    async def ledger(self, entry_type: str) -> list[tuple[int, str]]:
        async with business_transaction(self.worker, self.member.business_id) as conn:
            rows = await (
                await conn.execute(
                    "select amount, source_key from adaura.credit_ledger where business_id = %s"
                    " and entry_type = %s::adaura.ledger_entry_type order by created_at",
                    (self.member.business_id, entry_type),
                )
            ).fetchall()
        return [(int(amount), str(key)) for amount, key in rows]


@asynccontextmanager
async def billing(
    urls: tuple[str, str], t: Tenants, business: str, person: str
) -> AsyncIterator[Billing]:
    async with (
        AsyncConnectionPool(urls[0], min_size=1, max_size=3, open=False) as api,
        AsyncConnectionPool(urls[1], min_size=1, max_size=3, open=False) as worker,
    ):
        member = await owner(api, t, business, person)
        inbox, events, paddle = (
            PostgresPaddleInbox(api),
            PostgresBillingEvents(worker),
            FakePaddle(),
        )

        async def deliver(event_id: str, kind: str, data: dict[str, Any]) -> str:
            payload = p.event(kind, data, event_id=f"evt_{t.suffix}{business}{event_id}")
            assert await inbox.receive(payload["event_id"], kind, datetime.now(UTC), payload)
            return await process_event(events, paddle, await inbox_id(worker, payload["event_id"]))

        yield Billing(
            api,
            worker,
            member,
            PostgresBillingStore(api),
            inbox,
            events,
            paddle,
            t.suffix + business,
            deliver,
        )


def run(scenario: Callable[[], Coroutine[Any, Any, None]]) -> None:
    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)


def test_a_paid_checkout_grants_once_goes_read_only_and_recovers(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    s = tenants.suffix
    sub, txn, top_txn = f"sub_{s}", f"txn_{s}a", f"txn_{s}b"

    async def scenario() -> None:
        async with billing(urls, tenants, "a", "u1") as b:
            me, store, inbox, paddle, deliver = b.member, b.store, b.inbox, b.paddle, b.deliver
            other = await owner(b.api, tenants, "b", "u4")
            catalog = {item.code: item for item in await store.catalog()}
            # Prices come from the active catalog: a checkout only matches its own price.
            STARTER = catalog["sandbox_starter"].paddle_price_id  # noqa: N806
            TOP_UP = catalog["sandbox_top_up_50"].paddle_price_id  # noqa: N806

            # The Owner of A opens a checkout; B cannot see it.
            session = await store.open_session(me, catalog["sandbox_starter"])
            await store.attach_transaction(me, session, txn)
            assert await store.reusable_session(other, catalog["sandbox_starter"]) is None
            data = p.custom(me.business_id, session)
            paddle.subscriptions[sub] = p.subscription(
                sub, price=STARTER, custom_data=data, updated_at="2026-12-16T00:00:00Z"
            )
            paid = p.transaction(txn, sub_id=sub, price=STARTER, custom_data=data)

            # Paid once, delivered twice under two event IDs: one period, 100 credits.
            assert await deliver("1", "transaction.completed", paid) == "applied"
            assert await deliver("2", "transaction.completed", paid) == "ignored"
            assert await b.credits() == (100, 0)
            again = p.event("transaction.completed", paid, event_id=f"evt_{s}a1")
            assert not await inbox.receive(
                again["event_id"], "transaction.completed", datetime.now(UTC), again
            )

            # A failed renewal makes A read-only; an older readback changes nothing; recovery.
            async def mode() -> WriteMode:
                async with business_transaction(b.api, me.business_id) as conn:
                    return (await current_entitlement(conn)).write_mode

            paddle.subscriptions[sub].update(status="past_due", updated_at="2026-12-16T01:00:00Z")
            assert await deliver("3", "subscription.past_due", p.subscription(sub)) == "applied"
            assert await mode() is WriteMode.READ_ONLY
            paddle.subscriptions[sub].update(status="active", updated_at="2026-12-16T00:30:00Z")
            assert await deliver("4", "subscription.updated", p.subscription(sub)) == "ignored"
            assert await mode() is WriteMode.READ_ONLY
            paddle.subscriptions[sub]["updated_at"] = "2026-12-16T02:00:00Z"
            assert await deliver("5", "subscription.updated", p.subscription(sub)) == "applied"
            assert await mode() is WriteMode.FULL

            # A top-up adds 50 credits; a full refund takes them back.
            top = await store.open_session(me, catalog["sandbox_top_up_50"])
            await store.attach_transaction(me, top, top_txn)
            bought = p.transaction(
                top_txn, sub_id=None, price=TOP_UP, custom_data=p.custom(me.business_id, top)
            )
            assert await deliver("6", "transaction.completed", bought) == "applied"
            assert await b.credits() == (100, 50)
            refund = p.adjustment(f"adj_{s}", txn_id=top_txn)
            assert await deliver("7", "adjustment.updated", refund) == "applied"
            assert await b.credits() == (100, 0)

            # A forged checkout ID grants nothing, even with A's business ID.
            forged = p.transaction(
                f"txn_{s}c",
                sub_id=None,
                price=TOP_UP,
                custom_data=p.custom(me.business_id, uuid4()),
            )
            assert await deliver("8", "transaction.completed", forged) == "unmatched"
            assert await b.credits() == (100, 0)

            # End the subscription so later readbacks skip this test business.
            paddle.subscriptions[sub].update(status="canceled", updated_at="2026-12-16T03:00:00Z")
            assert await deliver("9", "subscription.canceled", p.subscription(sub)) == "applied"

    run(scenario)


def test_an_event_that_met_a_paddle_outage_can_be_queued_again(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    """The scheduler's sweep queues it as the worker role, which may add to the outbox but not
    read it. Twice for the same attempt is one message, not an error."""

    async def scenario() -> None:
        async with billing(urls, tenants, "a", "u1") as b:
            data = p.subscription(f"sub_{b.suffix}outage")
            b.paddle.down = True
            assert await b.deliver("outage", "subscription.updated", data) == "retry"
            event = await inbox_id(b.worker, f"evt_{b.suffix}outage")
            await b.events.requeue(event, 1)
            await b.events.requeue(event, 1)
            # Paddle answers again. It does not know this subscription, so the event ends here.
            b.paddle.down = False
            assert await process_event(b.events, b.paddle, event) == "unmatched"

    run(scenario)


DAY = 24 * 60


def test_an_upgrade_adds_the_share_of_the_month_left_once(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    """Starter -> Growth adds 300 credits times the share of the paid month that is left."""
    s = tenants.suffix

    async def scenario() -> None:
        async with billing(urls, tenants, "b", "u4") as b:
            sub = f"sub_{s}s"
            await b.subscribe(sub, f"txn_{s}s", "sandbox_starter")
            assert await b.credits() == (100, 0)
            month = NOW - timedelta(days=1)
            for days_gone, added in ((0, 300), (10, 200), (15, 150), (27, 30), (30, 0), (31, 0)):
                at = month + timedelta(days=days_gone)
                assert await b.upgrade_credits("sandbox_starter", "sandbox_growth", at) == added
            # A smaller plan never adds credits.
            assert await b.upgrade_credits("sandbox_growth", "sandbox_starter", month) == 0

            # The preview uses the same formula, now: 29 of the 30 days are left.
            growth = next(i for i in await b.store.catalog() if i.code == "sandbox_growth")
            assert await b.store.upgrade_credits(b.member, growth) == 290

            # 15 of the 30 days are left when Paddle changes the plan.
            assert await b.move_to(sub, "sandbox_growth", 14 * DAY) == "applied"
            assert await b.credits() == (250, 0)
            assert sorted(amount for amount, _ in await b.ledger("grant")) == [100, 150]
            assert (await b.entitlement()).campaign_slots == 10
            # "Used" is measured against the 250 credits this month was given.
            usage = await PostgresEntitlementStore(b.api).usage(b.member)
            assert (usage.monthly_credits, usage.monthly_granted) == (250, 250)
            # The same state delivered again under a new event ID is stale.
            assert (
                await b.deliver("replay", "subscription.updated", p.subscription(sub)) == "ignored"
            )
            # Down and up again: Growth is already paid for this month, so nothing is added.
            assert await b.move_to(sub, "sandbox_starter", 15 * DAY) == "applied"
            assert (await b.entitlement()).plan_code == "sandbox_growth"
            assert await b.move_to(sub, "sandbox_growth", 16 * DAY) == "applied"
            assert await b.credits() == (250, 0)
            assert await b.change(sub, 17 * DAY, "subscription.canceled", status="canceled") == (
                "applied"
            )

    run(scenario)


def test_a_downgrade_waits_for_the_renewal(urls: tuple[str, str], tenants: Tenants) -> None:
    s = tenants.suffix

    async def scenario() -> None:
        async with billing(urls, tenants, "a", "u1") as a:
            sub = f"sub_{s}g"
            await a.subscribe(sub, f"txn_{s}g", "sandbox_growth")
            assert await a.move_to(sub, "sandbox_starter", 1) == "applied"
            # The month is paid at Growth: its limits and credits stay.
            held = await a.entitlement()
            assert (held.plan_code, held.campaign_slots, held.connected_accounts) == (
                "sandbox_growth", 10, 3)
            assert await a.credits() == (400, 0)

            waiting = await a.store.subscription(a.member)
            assert waiting is not None
            assert (waiting.plan_code, waiting.paid_plan_code, waiting.paid_tier_rank) == (
                "sandbox_starter", "sandbox_growth", 2)

            # The renewal starts the smaller plan with its own credits.
            assert await a.renew(sub, f"txn_{s}r") == "applied"
            smaller = await a.entitlement()
            assert (smaller.plan_code, smaller.campaign_slots) == ("sandbox_starter", 3)
            assert await a.credits() == (100, 0)
            assert await a.change(sub, 2, "subscription.canceled", status="canceled") == "applied"

            # Once the paid month is over the bigger plan is not held, even before a renewal.
            over = f"sub_{s}o"
            await a.subscribe(over, f"txn_{s}o", "sandbox_growth",
                              iso(NOW - timedelta(days=31)), iso(NOW - timedelta(minutes=1)))
            assert await a.move_to(over, "sandbox_starter", 3) == "applied"
            assert (await a.entitlement()).plan_code == "sandbox_starter"
            assert await a.change(over, 4, "subscription.canceled", status="canceled") == "applied"

    run(scenario)


def test_spending_crosses_into_top_up_and_monthly_credits_end_with_the_plan(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    """No AI provider is needed: credits are held and settled exactly as a paid job does."""
    s = tenants.suffix

    async def scenario() -> None:
        async with billing(urls, tenants, "a", "u1") as a:
            sub = f"sub_{s}c"
            await a.subscribe(sub, f"txn_{s}c", "sandbox_starter")
            await a.top_up(f"txn_{s}t")
            assert await a.credits() == (100, 50)

            # 24 models (4 each) and 2 plans (1 each) leave 2 monthly credits.
            models = [await a.reserve(f"model:{n}", "model.generate") for n in range(24)]
            plans = [await a.reserve(f"plan:{n}", "plan.generate") for n in range(2)]
            assert all(h.monthly_held == 4 for h in models)
            # The prices shown on the Billing screen are the prices a hold takes.
            async with business_transaction(a.api, a.member.business_id) as conn:
                shown = {r.operation: r.credits for r in await read_rates(conn)}
            assert (shown["model.generate"], shown["plan.generate"]) == (4, 1)
            assert all(h.quoted_credits == shown["model.generate"] for h in models)
            assert await a.credits() == (2, 50)

            # The next model takes the last 2 monthly credits and 2 from the top-up.
            crossing = await a.reserve("model:crossing", "model.generate")
            assert (crossing.monthly_held, crossing.top_up_held) == (2, 2)
            assert await a.credits() == (0, 48)
            # Delivering 3 of 4: everything held comes back, then 3 are spent, monthly first.
            done = await a.settle(crossing, 3)
            assert done.status == "partially_settled"
            assert await a.credits() == (0, 49)
            # Settling twice changes nothing.
            assert (await a.settle(crossing, 3)).id == done.id
            assert await a.credits() == (0, 49)

            # Five failed models are released in full: their 20 credits are spendable again.
            for held in models[:5]:
                await a.settle(held, 0)
            await a.settle(plans[0], 1)
            assert await a.credits() == (20, 49)

            # The plan ends: the 20 unused monthly credits expire; the top-up stays.
            assert await a.change(sub, 1, "subscription.canceled", status="canceled") == "applied"
            assert await a.credits() == (0, 49)
            assert [
                amount for amount, key in await a.ledger("expiry") if key.endswith(":canceled")
            ] == [-20]
            # A model still running when the plan ended fails: its credits do not come back.
            await a.settle(models[5], 0)
            assert await a.credits() == (0, 49)
            # Without a plan, paid work is paid from the top-up alone.
            after = await a.reserve("model:after", "model.generate")
            assert (after.monthly_held, after.top_up_held) == (0, 4)
            assert await a.credits() == (0, 45)
            await a.settle(after, 0)
            assert await a.credits() == (0, 49)
            # A stale cancellation readback expires nothing twice.
            a.paddle.subscriptions[sub]["updated_at"] = iso(NOW)
            assert (
                await a.deliver("late", "subscription.canceled", p.subscription(sub)) == "ignored"
            )
            assert len(await a.ledger("expiry")) == 1

    run(scenario)
