"""Switching plans (FR-139, D52): the kind of change, what it costs, and every refusal.

One owner on Starter or Growth, with the in-memory Paddle. Nothing here grants credits or moves
a plan: only a verified webhook does, which the cloud tests cover.
"""

from dataclasses import replace
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest

from adaura.adapters.billing_accounts import SubscriptionSummary
from adaura.domain.billing.entitlements import EntitlementSource
from adaura.domain.identity.roles import MemberRole
from tests.fixtures import paddle_payloads as p
from tests.unit.billing_fakes import FakeBillingStore, FakePaddle
from tests.unit.test_billing_routes import (
    GROWTH,
    STARTER,
    TOP_UP,
    Entitlements,
    build,
    subscribed,
)

RENEWS = datetime(2027, 1, 15, tzinfo=UTC)
ON_STARTER = subscribed()
ON_GROWTH = replace(ON_STARTER, plan_code=GROWTH.code, plan_name=GROWTH.name,
                    paddle_price_id=p.PRICE_GROWTH, paid_plan_code=GROWTH.code,
                    paid_plan_name=GROWTH.name, paid_tier_rank=2)
# Paid at Growth, already moved to Starter's price at Paddle.
WAITING = replace(ON_STARTER, paid_plan_code=GROWTH.code, paid_plan_name=GROWTH.name,
                  paid_tier_rank=2)
SCALE = replace(GROWTH, id=uuid4(), code="sandbox_scale", name="Scale",
                paddle_price_id="pri_01scale", tier_rank=3)


def setup(summary: SubscriptionSummary | None, role: MemberRole = MemberRole.OWNER,
          **state: Any) -> tuple[Any, Any]:
    paddle = state.pop("paddle", None) or FakePaddle()
    if summary:
        paddle.subscriptions.setdefault(summary.paddle_subscription_id, p.subscription(
            summary.paddle_subscription_id, price=summary.paddle_price_id))
    store = FakeBillingStore(items=[STARTER, GROWTH, SCALE, TOP_UP], summary=summary,
                             upgrade_gain=150)
    state.setdefault("entitlements",
                     Entitlements(summary.paid_plan_code if summary else None))
    return build(role, billing=store, paddle=paddle, **state)


def preview(client: Any, code: str) -> Any:
    return client.get("/v1/billing/plan-change", params={"plan_code": code})


def switch(client: Any, code: str, kind: str) -> Any:
    return client.post("/v1/billing/plan-change", json={"plan_code": code, "kind": kind},
                       headers={"Idempotency-Key": str(uuid4())})


def test_an_upgrade_shows_paddles_amount_and_our_credits_then_charges() -> None:
    client, state = setup(ON_STARTER)
    assert preview(client, GROWTH.code).json() == {
        "kind": "upgrade", "plan_code": GROWTH.code, "plan_name": "Growth", "starts_at": None,
        "due_now_minor": 1500, "currency": "USD", "price_minor": 4900, "monthly_credits": 400,
        "credits_added": 150, "renews_at": "2027-01-15T00:00:00Z", "over_limits": []}
    assert state.paddle.changes == []
    done = switch(client, GROWTH.code, "upgrade")
    assert done.status_code == 200, done.json()
    assert done.json() == {"kind": "upgrade", "plan_code": GROWTH.code, "starts_at": None}
    assert state.paddle.changes == [("sub_01a", p.PRICE_GROWTH, True)]


def test_a_downgrade_is_free_starts_at_the_renewal_and_warns_about_limits() -> None:
    client, state = setup(ON_GROWTH, entitlements=Entitlements(GROWTH.code, slots_used=5))
    shown = preview(client, STARTER.code).json()
    assert (shown["kind"], shown["due_now_minor"], shown["credits_added"]) == ("downgrade", 0, 0)
    assert shown["starts_at"] == "2027-01-15T00:00:00Z"
    assert shown["over_limits"] == ["campaign_slots"]
    assert switch(client, STARTER.code, "downgrade").json()["starts_at"] == shown["starts_at"]
    assert state.paddle.changes == [("sub_01a", p.PRICE_STARTER, False)]


def test_a_waiting_downgrade_is_shown_and_can_be_undone_for_free() -> None:
    client, state = setup(WAITING)
    subscription = client.get("/v1/billing/usage").json()["subscription"]
    assert subscription["waiting_plan"] == {"code": STARTER.code, "name": "Starter",
                                            "starts_at": "2027-01-15T00:00:00Z"}
    assert preview(client, GROWTH.code).json()["kind"] == "keep"
    assert switch(client, GROWTH.code, "keep").status_code == 200
    assert state.paddle.changes == [("sub_01a", p.PRICE_GROWTH, False)]


def test_a_cancellation_hides_the_waiting_plan() -> None:
    client, _ = setup(replace(WAITING, scheduled_change="cancel", scheduled_change_at=RENEWS))
    assert client.get("/v1/billing/usage").json()["subscription"]["waiting_plan"] is None


ENDING = {"scheduled_change": "cancel", "scheduled_change_at": RENEWS}


@pytest.mark.parametrize(("summary", "target", "status", "code"), [
    (None, GROWTH.code, 409, "no_subscription"),
    (ON_STARTER, STARTER.code, 409, "plan_unchanged"),
    (WAITING, STARTER.code, 409, "plan_unchanged"),
    (WAITING, SCALE.code, 409, "downgrade_waiting"),
    (replace(ON_STARTER, status="past_due"), GROWTH.code, 409, "payment_needed"),
    (replace(ON_STARTER, status="paused"), GROWTH.code, 409, "payment_needed"),
    (replace(ON_GROWTH, **ENDING), STARTER.code, 409, "plan_ending"),
    (ON_STARTER, TOP_UP.code, 404, "plan_not_found"),
])
def test_a_change_that_makes_no_sense_is_refused_before_paddle_changes(
    summary: SubscriptionSummary | None, target: str, status: int, code: str
) -> None:
    client, state = setup(summary)
    for answer in (preview(client, target), switch(client, target, "upgrade")):
        assert (answer.status_code, answer.json()["code"]) == (status, code)
    assert state.paddle.changes == []


def test_an_upgrade_is_allowed_while_a_cancellation_is_scheduled() -> None:
    client, _ = setup(replace(ON_STARTER, **ENDING))
    assert switch(client, GROWTH.code, "upgrade").status_code == 200


def test_a_test_plan_blocks_switching() -> None:
    entitlements = Entitlements(GROWTH.code)
    entitlements.e = replace(entitlements.e, source=EntitlementSource.OVERRIDE)
    client, _ = setup(ON_STARTER, entitlements=entitlements)
    assert preview(client, GROWTH.code).json()["code"] == "test_plan_active"


def test_a_change_paddle_has_but_we_have_not_seen_yet_must_finish_first() -> None:
    paddle = FakePaddle(subscriptions={"sub_01a": p.subscription(price=p.PRICE_GROWTH)})
    client, state = setup(ON_STARTER, paddle=paddle)
    answer = switch(client, GROWTH.code, "upgrade")
    assert (answer.status_code, answer.json()["code"]) == (409, "change_in_progress")
    assert state.paddle.changes == []


def test_a_free_change_that_became_a_paid_one_is_not_charged() -> None:
    """The month ended between the preview and the click: "keep" would now be an upgrade."""
    client, state = setup(ON_STARTER)
    answer = switch(client, GROWTH.code, "keep")
    assert (answer.status_code, answer.json()["code"]) == (409, "plan_change_outdated")
    assert state.paddle.changes == []


@pytest.mark.parametrize(("refusal", "status", "code"), [
    ("subscription_payment_declined", 402, "payment_declined"),
    ("subscription_locked_renewal", 409, "too_close_to_renewal"),
    ("subscription_update_transaction_balance_less_than_charge_limit", 409,
     "too_close_to_renewal"),
    ("subscription_update_when_past_due", 409, "payment_needed"),
    ("subscription_locked_pending_changes", 409, "change_in_progress"),
    ("subscription_locked_processing", 409, "change_in_progress"),
    ("subscription_payment_attempt_pending", 409, "change_in_progress"),
    ("subscription_outstanding_transaction", 409, "change_in_progress"),
    ("something_new", 503, "billing_unavailable"),
])
def test_paddles_refusals_are_explained(refusal: str, status: int, code: str) -> None:
    client, _ = setup(ON_STARTER, paddle=FakePaddle(change_refusal=refusal))
    answer = switch(client, GROWTH.code, "upgrade")
    assert (answer.status_code, answer.json()["code"]) == (status, code)


@pytest.mark.parametrize(("applied", "status"), [(True, 200), (False, 503)])
def test_a_lost_answer_is_settled_by_reading_the_subscription_back(
    applied: bool, status: int
) -> None:
    client, state = setup(ON_STARTER, paddle=FakePaddle(lose_answer=True, apply_lost=applied))
    assert switch(client, GROWTH.code, "upgrade").status_code == status
    assert len(state.paddle.changes) == 1


def test_only_the_owner_may_look_or_switch_and_paddle_may_be_down() -> None:
    client, _ = setup(ON_STARTER, role=MemberRole.EDITOR)
    assert preview(client, GROWTH.code).status_code == 403
    assert switch(client, GROWTH.code, "upgrade").status_code == 403
    client, _ = setup(ON_STARTER, paddle=FakePaddle(down=True))
    assert preview(client, GROWTH.code).json()["code"] == "billing_unavailable"
