"""Paddle billing on the Supabase Cloud test project, as the runtime roles (FR-129 to FR-138, D52).

The API role opens the checkout and saves events; the worker role applies them through the
definer functions. Paddle itself is the in-memory fake: this proves the SQL keeps the rules the
unit tests check against fakes (one grant per Paddle ID, newer snapshots only, read-only on a
failed renewal, refunds never below zero, and tenant isolation of checkout records).
"""

import asyncio
import os
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.billing_accounts import PostgresBillingStore
from adaura.adapters.billing_events import PostgresBillingEvents, PostgresPaddleInbox
from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.tenancy import Member, business_transaction, resolve_member
from adaura.domain.billing.entitlements import WriteMode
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
        row = await (await conn.execute(
            "select monthly_available, top_up_available from adaura.credit_balances"
            " where business_id = %s", (business,))).fetchone()
    return (int(row[0]), int(row[1])) if row else (0, 0)


def test_a_paid_checkout_grants_once_goes_read_only_and_recovers(
    urls: tuple[str, str], tenants: Tenants
) -> None:
    s = tenants.suffix
    sub, txn, top_txn = f"sub_{s}", f"txn_{s}a", f"txn_{s}b"

    async def scenario() -> None:
        async with (
            AsyncConnectionPool(urls[0], min_size=1, max_size=3, open=False) as api,
            AsyncConnectionPool(urls[1], min_size=1, max_size=3, open=False) as worker,
        ):
            me = await owner(api, tenants, "a", "u1")
            other = await owner(api, tenants, "b", "u4")
            store, inbox = PostgresBillingStore(api), PostgresPaddleInbox(api)
            events, paddle = PostgresBillingEvents(worker), FakePaddle()
            catalog = {item.code: item for item in await store.catalog()}
            # Prices come from the active catalog: a checkout only matches its own price.
            STARTER = catalog["sandbox_starter"].paddle_price_id  # noqa: N806
            TOP_UP = catalog["sandbox_top_up_50"].paddle_price_id  # noqa: N806

            async def deliver(event_id: str, kind: str, data: dict[str, Any]) -> str:
                payload = p.event(kind, data, event_id=f"evt_{s}{event_id}")
                assert await inbox.receive(payload["event_id"], kind, datetime.now(UTC), payload)
                async with worker.connection() as conn:
                    row = await (await conn.execute(
                        "select id from adaura.inbox_events where provider = 'paddle'"
                        " and provider_event_id = %s", (payload["event_id"],))).fetchone()
                assert row is not None
                return await process_event(events, paddle, row[0])

            # The Owner of A opens a checkout; B cannot see it.
            session = await store.open_session(me, catalog["sandbox_starter"])
            await store.attach_transaction(me, session, txn)
            assert await store.reusable_session(other, catalog["sandbox_starter"]) is None
            data = p.custom(me.business_id, session)
            paddle.subscriptions[sub] = p.subscription(sub, price=STARTER, custom_data=data,
                                                       updated_at="2026-12-16T00:00:00Z")
            paid = p.transaction(txn, sub_id=sub, price=STARTER, custom_data=data)

            # Paid once, delivered twice under two event IDs: one period, 100 credits.
            assert await deliver("1", "transaction.completed", paid) == "applied"
            assert await deliver("2", "transaction.completed", paid) == "ignored"
            assert await credits(worker, me.business_id) == (100, 0)
            again = p.event("transaction.completed", paid, event_id=f"evt_{s}1")
            assert not await inbox.receive(again["event_id"], "transaction.completed",
                                           datetime.now(UTC), again)

            # A failed renewal makes A read-only; an older readback changes nothing; recovery.
            async def mode() -> WriteMode:
                async with business_transaction(api, me.business_id) as conn:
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

            # A top-up adds 50 credits; refunding it after 30 were spent leaves none.
            top = await store.open_session(me, catalog["sandbox_top_up_50"])
            await store.attach_transaction(me, top, top_txn)
            bought = p.transaction(top_txn, sub_id=None, price=TOP_UP,
                                   custom_data=p.custom(me.business_id, top))
            assert await deliver("6", "transaction.completed", bought) == "applied"
            assert await credits(worker, me.business_id) == (100, 50)
            refund = p.adjustment(f"adj_{s}", txn_id=top_txn)
            assert await deliver("7", "adjustment.updated", refund) == "applied"
            assert await credits(worker, me.business_id) == (100, 0)

            # A forged checkout ID grants nothing, even with A's business ID.
            forged = p.transaction(f"txn_{s}c", sub_id=None, price=TOP_UP,
                                   custom_data=p.custom(me.business_id, uuid4()))
            assert await deliver("8", "transaction.completed", forged) == "unmatched"
            assert await credits(worker, me.business_id) == (100, 0)

            # End the subscription so later readbacks skip this test business.
            paddle.subscriptions[sub].update(status="canceled", updated_at="2026-12-16T03:00:00Z")
            assert await deliver("9", "subscription.canceled", p.subscription(sub)) == "applied"

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)
