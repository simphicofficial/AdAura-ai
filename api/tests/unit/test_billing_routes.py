"""Owner billing handoffs, usage with upgrade advice, and the Paddle webhook (D52)."""

import hashlib
import hmac
import time
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.billing_accounts import CatalogItem, SubscriptionSummary
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.billing import router
from adaura.api.routes.webhooks import router as webhooks
from adaura.domain.billing.entitlements import Entitlement, EntitlementSource, Usage, WriteMode
from adaura.domain.identity.members import Profile
from adaura.domain.identity.roles import MemberRole
from tests.fixtures import paddle_payloads as p
from tests.unit.billing_fakes import FakeBillingStore, FakePaddle
from tests.unit.creative_fakes import FakeLedger, FakeQuotes

STARTER = CatalogItem(uuid4(), "sandbox_starter", "Starter", "subscription", p.PRICE_STARTER,
                      1900, "USD", 100, 0, 3, 1, 1)
GROWTH = CatalogItem(uuid4(), "sandbox_growth", "Growth", "subscription", p.PRICE_GROWTH,
                     4900, "USD", 400, 0, 10, 3, 2)
TOP_UP = CatalogItem(uuid4(), "sandbox_top_up_50", "50 credits", "top_up", p.PRICE_TOP_UP,
                     1000, "USD", 0, 50, None, None, None)
SECRET = "pdl_ntfset_01secret"


class Entitlements:
    def __init__(self, plan: str | None = None, read_only: bool = False,
                 slots_used: int = 3) -> None:
        self.slots_used = slots_used
        self.e = Entitlement(plan, plan, 3 if plan else 0, 1 if plan else 0,
                             WriteMode.READ_ONLY if read_only else WriteMode.FULL,
                             EntitlementSource.SUBSCRIPTION if plan else EntitlementSource.NONE)

    async def current(self, member: Member) -> Entitlement:
        return self.e

    async def usage(self, member: Member) -> Usage:
        return Usage(self.e, self.slots_used, 0, 0, 0, 0)


class Team:
    def __init__(self, email: str | None = "owner@noor.test") -> None:
        self.email = email

    async def profile(self, member: Member) -> Profile:
        return Profile(member.user_id, self.email, None, member.business_id, "Noor")


class Inbox:
    def __init__(self) -> None:
        self.seen: dict[str, dict[str, Any]] = {}

    async def receive(self, event_id: str, event_type: str, occurred_at: datetime,
                      payload: dict[str, Any]) -> bool:
        if event_id in self.seen:
            return False
        self.seen[event_id] = payload
        return True


def build(role: MemberRole = MemberRole.OWNER, **state: Any) -> tuple[TestClient, Any]:
    me = Member(uuid4(), uuid4(), uuid4(), role, "user_x", "org_x")
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.include_router(webhooks)
    app.state.billing = FakeBillingStore(items=[STARTER, GROWTH, TOP_UP])
    app.state.paddle = FakePaddle()
    app.state.team = Team()
    app.state.entitlements = Entitlements()
    app.state.paddle_inbox = Inbox()
    app.state.paddle_webhook_secret = SECRET
    for name, value in state.items():
        setattr(app.state, name, value)
    app.dependency_overrides[current_member] = lambda: me
    return TestClient(app, raise_server_exceptions=False), app.state


def subscribed() -> SubscriptionSummary:
    return SubscriptionSummary("sub_01a", "ctm_01", "sandbox_starter", "active",
                               datetime(2027, 1, 15, tzinfo=UTC), None, None, None, None,
                               "Starter", p.PRICE_STARTER, "sandbox_starter", "Starter", 1)


def checkout(client: TestClient, plan: str = "sandbox_starter") -> Any:
    return client.post("/v1/billing/checkout", json={"plan_code": plan},
                       headers={"Idempotency-Key": str(uuid4())})


def test_every_member_sees_the_catalog_with_prices() -> None:
    client, _ = build(MemberRole.VIEWER)
    plans = client.get("/v1/billing/plans").json()["plans"]
    assert [plan["code"] for plan in plans] == ["sandbox_starter", "sandbox_growth",
                                                "sandbox_top_up_50"]
    assert plans[0]["price_minor"] == 1900 and plans[0]["currency"] == "USD"


def test_checkout_binds_the_business_and_the_catalog_price_on_the_server() -> None:
    client, state = build()
    answer = checkout(client)
    assert answer.status_code == 201, answer.json()
    body = answer.json()
    customer, price, custom = state.paddle.created[0]
    assert price == p.PRICE_STARTER and customer == "ctm_01"
    assert custom["adaura_checkout_id"] == body["checkout_id"]
    assert set(custom) == {"adaura_business_id", "adaura_checkout_id"}
    # Asking again for the same plan reuses the open checkout and its transaction.
    assert checkout(client).json()["transaction_id"] == body["transaction_id"]
    assert len(state.paddle.created) == 1


def test_choosing_another_plan_replaces_the_open_checkout() -> None:
    client, state = build()
    first = checkout(client).json()
    second = checkout(client, "sandbox_growth").json()
    assert second["transaction_id"] != first["transaction_id"]
    statuses = sorted(row["status"] for row in state.billing.sessions.values())
    assert statuses == ["expired", "open"]


def test_a_business_with_a_plan_cannot_buy_a_second_one() -> None:
    store = FakeBillingStore(items=[STARTER, GROWTH, TOP_UP], summary=subscribed())
    client, _ = build(billing=store)
    answer = checkout(client, "sandbox_growth")
    assert answer.status_code == 409 and answer.json()["code"] == "subscription_exists"


def test_top_ups_need_a_plan_and_a_top_up_code() -> None:
    client, _ = build()
    headers = {"Idempotency-Key": str(uuid4())}
    refused = client.post("/v1/billing/top-ups", json={"code": "sandbox_top_up_50"},
                          headers=headers)
    assert refused.status_code == 409 and refused.json()["code"] == "no_subscription"
    store = FakeBillingStore(items=[STARTER, GROWTH, TOP_UP], summary=subscribed(),
                             customer_id="ctm_09")
    client, state = build(billing=store)
    bought = client.post("/v1/billing/top-ups", json={"code": "sandbox_top_up_50"},
                         headers={"Idempotency-Key": str(uuid4())})
    assert bought.status_code == 201 and bought.json()["kind"] == "top_up"
    assert state.paddle.created[0][:2] == ("ctm_09", p.PRICE_TOP_UP)
    wrong = client.post("/v1/billing/top-ups", json={"code": "sandbox_starter"},
                        headers={"Idempotency-Key": str(uuid4())})
    assert wrong.status_code == 404 and wrong.json()["code"] == "plan_not_found"


def test_paddle_down_leaves_no_open_checkout() -> None:
    client, state = build(paddle=FakePaddle(down=True))
    answer = checkout(client)
    assert answer.status_code == 503 and answer.json()["code"] == "billing_unavailable"
    assert [row["status"] for row in state.billing.sessions.values()] == ["expired"]


def test_an_owner_without_an_email_cannot_pay_yet() -> None:
    client, state = build(team=Team(email=None))
    answer = checkout(client)
    assert answer.status_code == 409 and answer.json()["code"] == "owner_email_missing"
    assert state.paddle.created == []


def test_a_concurrent_checkout_is_asked_to_retry() -> None:
    store = FakeBillingStore(items=[STARTER], busy=True)
    answer = checkout(build(billing=store)[0])
    assert answer.status_code == 409 and answer.json()["code"] == "checkout_in_progress"
    assert answer.headers["Retry-After"] == "2"


def test_unknown_plans_and_bad_codes_are_refused() -> None:
    client, _ = build()
    assert checkout(client, "sandbox_scale").json()["code"] == "plan_not_found"
    assert checkout(client, "Robert'); drop").status_code == 422


def test_billing_recovery_stays_open_while_read_only() -> None:
    client, _ = build(entitlements=Entitlements("sandbox_starter", read_only=True))
    assert checkout(client).status_code == 201


def test_the_portal_needs_a_billing_account_and_is_scoped_to_the_subscription() -> None:
    client, _ = build()
    refused = client.post("/v1/billing/portal")
    assert refused.status_code == 409 and refused.json()["code"] == "no_billing_account"
    store = FakeBillingStore(items=[STARTER], summary=subscribed(), customer_id="ctm_01")
    opened = build(billing=store)[0].post("/v1/billing/portal")
    assert opened.status_code == 200 and opened.json()["url"].startswith(
        "https://sandbox-customer-portal.paddle.com/")


def test_usage_shows_the_subscription_and_the_next_tier_when_full() -> None:
    store = FakeBillingStore(items=[STARTER, GROWTH, TOP_UP], summary=subscribed())
    client, _ = build(MemberRole.VIEWER, billing=store,
                      entitlements=Entitlements("sandbox_starter"))
    body = client.get("/v1/billing/usage").json()
    assert body["subscription"]["status"] == "active"
    assert body["upgrade"] == {"kind": "next", "plan_code": "sandbox_growth",
                               "reached": ["campaign_slots", "credits"]}


def test_every_member_sees_the_credit_rates_in_force() -> None:
    client, _ = build(MemberRole.VIEWER, quotes=FakeQuotes(FakeLedger()))
    response = client.get("/v1/billing/rates")
    assert response.status_code == 200
    assert response.json() == {"rates": [
        {"operation": "fitting.generate", "credits": 4, "rate_version": 1},
        {"operation": "model.generate", "credits": 4, "rate_version": 1},
    ]}
    client, _ = build(quotes=None)
    assert client.get("/v1/billing/rates").json()["code"] == "billing_unavailable"


def test_billing_without_paddle_answers_unavailable() -> None:
    client, _ = build(paddle=None)
    assert checkout(client).status_code == 503


def signature(body: bytes, secret: str = SECRET) -> str:
    stamp = str(int(time.time()))
    digest = hmac.new(secret.encode(), f"{stamp}:".encode() + body, hashlib.sha256).hexdigest()
    return f"ts={stamp};h1={digest}"


def test_a_signed_paddle_event_is_saved_once_and_acknowledged() -> None:
    client, state = build()
    body = p.body(p.event("transaction.completed", p.transaction()))
    for _ in range(2):
        answer = client.post("/v1/webhooks/paddle", content=body,
                             headers={"Paddle-Signature": signature(body)})
        assert answer.status_code == 200
    assert list(state.paddle_inbox.seen) == ["evt_01a"]


def test_unsigned_or_altered_paddle_events_are_refused_before_saving() -> None:
    client, state = build()
    body = p.body(p.event("transaction.completed", p.transaction()))
    for headers, content in (({}, body),
                             ({"Paddle-Signature": signature(body, "wrong")}, body),
                             ({"Paddle-Signature": signature(body)}, body + b" ")):
        answer = client.post("/v1/webhooks/paddle", content=content, headers=headers)
        assert answer.status_code == 400 and answer.json()["code"] == "signature_invalid"
    bad_id = p.body(p.event("transaction.completed", p.transaction(), event_id="nope"))
    answer = client.post("/v1/webhooks/paddle", content=bad_id,
                         headers={"Paddle-Signature": signature(bad_id)})
    assert answer.status_code == 400 and answer.json()["code"] == "event_invalid"
    assert state.paddle_inbox.seen == {}


def test_the_paddle_webhook_accepts_sandbox_simulation_events() -> None:
    # Paddle's simulations send ntfsimevt_ IDs; they are how the sandbox checks are run.
    client, state = build()
    body = p.body(p.event("transaction.completed", p.transaction(), event_id="ntfsimevt_01m9zx"))
    answer = client.post("/v1/webhooks/paddle", content=body,
                         headers={"Paddle-Signature": signature(body)})
    assert answer.status_code == 200
    assert "ntfsimevt_01m9zx" in state.paddle_inbox.seen


def test_the_paddle_webhook_is_unavailable_until_configured() -> None:
    client, _ = build(paddle_webhook_secret=None)
    answer = client.post("/v1/webhooks/paddle", content=b"{}")
    assert answer.status_code == 503 and answer.json()["code"] == "webhooks_unavailable"
