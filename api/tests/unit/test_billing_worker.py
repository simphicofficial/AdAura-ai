from uuid import uuid4

import pytest

from adaura.workers.billing import MAX_ATTEMPTS, process_event, reconcile, sweep
from tests.fixtures import paddle_payloads as p
from tests.unit.billing_fakes import FakeEvents, FakePaddle

pytestmark = pytest.mark.anyio

BUSINESS = uuid4()


def subscribed(events: FakeEvents, paddle: FakePaddle, **changes: object) -> str:
    """A subscription checkout of BUSINESS, as Paddle reports it."""
    checkout = events.add_session(BUSINESS, "subscription")
    paddle.subscriptions["sub_01a"] = p.subscription(custom_data=p.custom(BUSINESS, checkout),
                                                     **changes)  # type: ignore[arg-type]
    return str(checkout)


def first_payment(checkout: str) -> dict[str, object]:
    return p.event("transaction.completed", p.transaction(
        custom_data={"adaura_business_id": str(BUSINESS), "adaura_checkout_id": checkout}),
        event_id="evt_txn")


async def run(events: FakeEvents, paddle: FakePaddle, payload: dict[str, object]) -> str:
    return await process_event(events, paddle, events.add_event(payload))


async def test_a_paid_checkout_activates_the_plan_and_grants_once() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    checkout = subscribed(events, paddle)
    assert await run(events, paddle, p.event("subscription.created", p.subscription())) == \
        "applied"
    payment = first_payment(checkout)
    assert await run(events, paddle, payment) == "applied"
    assert await run(events, paddle, payment) == "ignored"  # the same event delivered twice
    assert events.credits(BUSINESS) == 100
    assert len(events.completed) == 1


async def test_a_payment_before_the_subscription_event_records_the_subscription_first() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    checkout = subscribed(events, paddle)
    assert await run(events, paddle, first_payment(checkout)) == "applied"
    assert events.subs["sub_01a"].business == BUSINESS and events.credits(BUSINESS) == 100
    # The late subscription.created changes nothing: the readback is not newer.
    assert await run(events, paddle, p.event("subscription.created", p.subscription())) == \
        "ignored"


async def test_an_older_snapshot_never_replaces_a_newer_one() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    subscribed(events, paddle, status="past_due", updated_at="2026-12-20T00:00:00Z")
    await run(events, paddle, p.event("subscription.past_due", p.subscription()))
    paddle.subscriptions["sub_01a"]["updated_at"] = "2026-12-19T00:00:00Z"
    paddle.subscriptions["sub_01a"]["status"] = "active"
    assert await run(events, paddle, p.event("subscription.updated", p.subscription())) == \
        "ignored"
    assert events.subs["sub_01a"].snap.status == "past_due"


async def test_events_without_our_checkout_grant_nothing() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    paddle.subscriptions["sub_01a"] = p.subscription(custom_data=None)
    assert await run(events, paddle, p.event("subscription.created", p.subscription())) == \
        "unmatched"
    forged = p.custom(BUSINESS, uuid4())  # a checkout ID that was never issued
    paddle.subscriptions["sub_01a"] = p.subscription(custom_data=forged)
    assert await run(events, paddle, p.event("subscription.created", p.subscription())) == \
        "unmatched"
    other = events.add_session(uuid4(), "subscription")  # another business's checkout
    paddle.subscriptions["sub_01a"] = p.subscription(custom_data=p.custom(BUSINESS, other))
    assert await run(events, paddle, p.event("subscription.created", p.subscription())) == \
        "unmatched"
    assert events.subs == {} and events.ledger == {}


async def test_a_subscription_paddle_does_not_know_is_unmatched_not_retried() -> None:
    # Paddle's simulations send sample IDs that do not exist; a 404 never improves on retry.
    events, paddle = FakeEvents(), FakePaddle()
    for payload in (p.event("subscription.created", p.subscription(sub_id="sub_01sim")),
                    p.event("transaction.completed",
                            p.transaction(sub_id="sub_01sim", custom_data=None))):
        inbox = events.add_event(payload)
        assert await process_event(events, paddle, inbox) == "unmatched"
        assert events.inbox[inbox]["outcome"] == "unmatched"
    assert events.subs == {} and events.ledger == {}


async def test_a_second_open_subscription_is_a_conflict_not_a_grant() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    subscribed(events, paddle)
    await run(events, paddle, p.event("subscription.created", p.subscription()))
    second = events.add_session(BUSINESS, "subscription")
    paddle.subscriptions["sub_02b"] = p.subscription(sub_id="sub_02b",
                                                     custom_data=p.custom(BUSINESS, second))
    payload = p.event("subscription.created", p.subscription(sub_id="sub_02b"))
    assert await run(events, paddle, payload) == "conflict"
    assert "sub_02b" not in events.subs


async def test_renewals_grant_per_transaction_and_ignore_proration() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    checkout = subscribed(events, paddle)
    await run(events, paddle, first_payment(checkout))
    assert await run(events, paddle, renewal()) == "applied"
    proration = p.event("transaction.completed", p.transaction(
        txn_id="txn_03", origin="subscription_update"), event_id="evt_prorate")
    assert await run(events, paddle, proration) == "ignored"
    assert set(events.periods) == {"txn_01a", "txn_02"}


def renewal() -> dict[str, object]:
    return p.event("transaction.completed", p.transaction(
        txn_id="txn_02", origin="subscription_recurring", starts_at="2027-01-15T10:00:00Z",
        ends_at="2027-02-15T10:00:00Z"), event_id="evt_renew")


async def test_a_renewal_is_granted_at_the_plan_it_was_paid_for() -> None:
    # Paddle does not promise an order: the renewal can arrive before the change of plan.
    events, paddle = FakeEvents(), FakePaddle()
    checkout = subscribed(events, paddle, price=p.PRICE_GROWTH)
    await run(events, paddle, first_payment(checkout))
    assert events.credits(BUSINESS) == 400
    subscribed(events, paddle, price=p.PRICE_STARTER, updated_at="2027-01-15T10:00:00Z")
    assert await run(events, paddle, renewal()) == "applied"
    assert events.credits(BUSINESS) == 400 + 100


async def test_a_renewal_waits_while_the_plan_cannot_be_read() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    checkout = subscribed(events, paddle)
    await run(events, paddle, first_payment(checkout))
    paddle.down = True
    assert await run(events, paddle, renewal()) == "retry"
    assert events.credits(BUSINESS) == 100
    paddle.down = False
    assert await run(events, paddle, renewal()) == "applied"
    assert events.credits(BUSINESS) == 200


async def test_a_paid_renewal_is_granted_even_when_the_new_price_is_unknown() -> None:
    # The change of plan itself is reported as unmatched; the customer has paid and can work.
    events, paddle = FakeEvents(), FakePaddle()
    checkout = subscribed(events, paddle)
    await run(events, paddle, first_payment(checkout))
    subscribed(events, paddle, price="pri_elsewhere", updated_at="2027-01-15T10:00:00Z")
    assert await run(events, paddle, renewal()) == "applied"
    assert events.credits(BUSINESS) == 200


async def test_a_top_up_needs_a_matching_top_up_checkout() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    checkout = events.add_session(BUSINESS, "top_up", p.PRICE_TOP_UP)
    data = p.transaction(txn_id="txn_01top", sub_id=None, price=p.PRICE_TOP_UP,
                         custom_data=p.custom(BUSINESS, checkout))
    assert await run(events, paddle, p.event("transaction.completed", data)) == "applied"
    assert await run(events, paddle, p.event("transaction.completed", data, "e2")) == "ignored"
    assert events.credits(BUSINESS) == 50
    wrong_price = p.transaction(txn_id="txn_02top", sub_id=None, price=p.PRICE_STARTER,
                                custom_data=p.custom(BUSINESS, checkout))
    assert await run(events, paddle, p.event("transaction.completed", wrong_price, "e3")) == \
        "unmatched"


async def test_a_refunded_top_up_is_taken_back_but_never_below_zero() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    checkout = events.add_session(BUSINESS, "top_up", p.PRICE_TOP_UP)
    await run(events, paddle, p.event("transaction.completed", p.transaction(
        txn_id="txn_01top", sub_id=None, price=p.PRICE_TOP_UP,
        custom_data=p.custom(BUSINESS, checkout))))
    events.ledger["spent"] = (BUSINESS, -30)  # 30 of the 50 were used before the refund
    assert await run(events, paddle, p.event("adjustment.updated", p.adjustment())) == "applied"
    assert events.credits(BUSINESS) == 0
    assert await run(events, paddle, p.event("adjustment.updated", p.adjustment(), "e2")) == \
        "applied"
    assert events.credits(BUSINESS) == 0


async def test_paddle_down_retries_then_fails_after_the_last_attempt() -> None:
    events, paddle = FakeEvents(), FakePaddle(down=True)
    inbox = events.add_event(p.event("subscription.updated", p.subscription()))
    assert await process_event(events, paddle, inbox) == "retry"
    assert events.inbox[inbox]["outcome"] is None and "PaddleUnavailable" in \
        events.inbox[inbox]["error"]
    events.inbox[inbox]["attempts"] = MAX_ATTEMPTS - 1
    assert await process_event(events, paddle, inbox) == "failed"
    assert await process_event(events, paddle, inbox) == "skipped"


async def test_the_sweep_requeues_unfinished_rows_and_fails_exhausted_ones() -> None:
    events = FakeEvents()
    waiting = events.add_event(p.event("subscription.updated", p.subscription()), attempts=1)
    stuck = events.add_event(p.event("subscription.updated", p.subscription()),
                             attempts=MAX_ATTEMPTS)
    assert await sweep(events) == {"requeued": 1, "failed": 1}
    assert events.requeued == [(waiting, 1)] and events.inbox[stuck]["outcome"] == "failed"


async def test_reconcile_repairs_a_lost_webhook_without_double_grants() -> None:
    events, paddle = FakeEvents(), FakePaddle()
    checkout = subscribed(events, paddle)
    paddle.transactions = [p.transaction(custom_data={
        "adaura_business_id": str(BUSINESS), "adaura_checkout_id": checkout})]
    counts = await reconcile(events, paddle)
    assert counts == {"subscriptions": 0, "transactions": 1, "errors": 0}
    assert events.credits(BUSINESS) == 100
    again = await reconcile(events, paddle)
    assert again["subscriptions"] == 1 and events.credits(BUSINESS) == 100


async def test_reconcile_survives_paddle_being_down() -> None:
    events, paddle = FakeEvents(), FakePaddle(down=True)
    assert (await reconcile(events, paddle))["errors"] == 1
