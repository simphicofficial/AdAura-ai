from datetime import UTC, datetime
from uuid import uuid4

from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.billing.paddle_events import (
    CustomData,
    Ignore,
    PaidPeriod,
    RefreshSubscription,
    Refund,
    TopUp,
    custom_data,
    parse_subscription,
    plan_work,
)
from tests.fixtures import paddle_payloads as p

BUSINESS = uuid4()
CHECKOUT = uuid4()
HINT = CustomData(BUSINESS, CHECKOUT)


def test_custom_data_needs_both_ids_as_uuids() -> None:
    assert custom_data(p.custom(BUSINESS, CHECKOUT)) == HINT
    assert custom_data(None) is None
    assert custom_data({"adaura_business_id": str(BUSINESS)}) is None
    assert custom_data({"adaura_business_id": "x", "adaura_checkout_id": str(CHECKOUT)}) is None
    assert custom_data("not a mapping") is None


def test_a_first_subscription_payment_opens_a_period_and_carries_its_checkout() -> None:
    work = plan_work(p.event("transaction.completed",
                             p.transaction(custom_data=p.custom(BUSINESS, CHECKOUT))))
    assert work == PaidPeriod("sub_01a", "txn_01a", datetime(2026, 12, 15, 10, tzinfo=UTC),
                              datetime(2027, 1, 15, 10, tzinfo=UTC), HINT)


def test_a_renewal_opens_a_period_without_custom_data() -> None:
    work = plan_work(p.event("transaction.completed",
                             p.transaction(txn_id="txn_02", origin="subscription_recurring")))
    assert isinstance(work, PaidPeriod) and work.hint is None and work.transaction_id == "txn_02"


def test_proration_and_payment_method_transactions_grant_nothing() -> None:
    for origin in ("subscription_update", "subscription_payment_method_change"):
        work = plan_work(p.event("transaction.completed", p.transaction(origin=origin)))
        assert isinstance(work, Ignore)


def test_a_one_time_purchase_is_a_top_up() -> None:
    work = plan_work(p.event("transaction.completed", p.transaction(
        txn_id="txn_01top", sub_id=None, price=p.PRICE_TOP_UP,
        custom_data=p.custom(BUSINESS, CHECKOUT))))
    assert work == TopUp("txn_01top", p.PRICE_TOP_UP, HINT)


def test_subscription_events_and_failed_payments_only_refresh() -> None:
    for kind in ("subscription.created", "subscription.updated", "subscription.past_due",
                 "subscription.canceled", "subscription.paused", "subscription.resumed",
                 "subscription.activated"):
        assert plan_work(p.event(kind, p.subscription())) == RefreshSubscription("sub_01a")
    assert plan_work(p.event("transaction.past_due", p.transaction())) == \
        RefreshSubscription("sub_01a")
    assert plan_work(p.event("transaction.payment_failed", p.transaction())) == \
        RefreshSubscription("sub_01a")


def test_only_an_approved_refund_or_chargeback_removes_credits() -> None:
    assert plan_work(p.event("adjustment.updated", p.adjustment())) == \
        Refund("adj_01a", "txn_01top")
    assert plan_work(p.event("adjustment.created", p.adjustment(action="chargeback"))) == \
        Refund("adj_01a", "txn_01top")
    assert isinstance(plan_work(p.event("adjustment.created",
                                        p.adjustment(status="pending_approval"))), Ignore)
    assert isinstance(plan_work(p.event("adjustment.created", p.adjustment(action="credit"))),
                      Ignore)


def test_unknown_and_malformed_events_are_ignored_with_a_reason() -> None:
    assert plan_work(p.event("customer.created", {"id": "ctm_01a"})) == \
        Ignore("not_billing: customer.created")
    broken = p.transaction()
    del broken["billing_period"]
    assert isinstance(plan_work(p.event("transaction.completed", broken)), Ignore)
    assert isinstance(plan_work({"event_type": "transaction.completed"}), Ignore)


def test_a_subscription_snapshot_reads_price_period_and_scheduled_change() -> None:
    snap = parse_subscription(p.subscription(
        custom_data=p.custom(BUSINESS, CHECKOUT),
        scheduled_change={"action": "cancel", "effective_at": "2027-01-15T10:00:00Z"}))
    assert snap.price_id == p.PRICE_STARTER and snap.status == "active"
    assert snap.scheduled_change == "cancel"
    assert snap.scheduled_change_at == datetime(2027, 1, 15, 10, tzinfo=UTC)
    assert snap.hint == HINT
    assert snap.updated_at == datetime(2026, 12, 15, 10, 0, 0, 123456, tzinfo=UTC)
    canceled = parse_subscription(p.subscription(status="canceled"))
    assert canceled.period_start is None and canceled.next_billed_at is None


@given(st.text(max_size=40))
def test_any_event_type_maps_to_one_kind_of_work(kind: str) -> None:
    work = plan_work(p.event(kind, p.transaction()))
    assert isinstance(work, (Ignore, PaidPeriod, RefreshSubscription, TopUp, Refund))
