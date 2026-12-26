"""Email choices, the unsubscribe link and Resend's signed reports over HTTP (D56)."""

import base64
import json
import logging
import os
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from svix.webhooks import Webhook

from adaura.adapters.email_deliveries import Kind, Preferences, Report, Unsubscribed
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.email import router
from adaura.api.routes.webhooks import router as webhooks
from adaura.domain.identity.roles import MemberRole

SECRET = "whsec_" + base64.b64encode(os.urandom(24)).decode()
TOKEN = "t" * 43
DELIVERY = UUID("0b0f3a52-1111-4222-8333-444455556666")


class Store:
    def __init__(self) -> None:
        self.on = True
        self.reports: list[Report] = []

    async def report(self, report: Report) -> bool:
        self.reports.append(report)
        return report.delivery_id == DELIVERY

    async def unsubscribe(self, token: str) -> Unsubscribed | None:
        if token != TOKEN:
            return None
        self.on = False
        return Unsubscribed("occasions", "Noor")

    async def preferences(self, member: Member) -> Preferences:
        return Preferences(self.on, False)

    async def choose(self, member: Member, kind: Kind, enabled: bool) -> Preferences:
        self.on = enabled
        return Preferences(self.on, False)


def build(role: MemberRole = MemberRole.OWNER, **state: Any) -> tuple[TestClient, Store]:
    app, store = FastAPI(), Store()
    install_error_handlers(app)
    app.include_router(router)
    app.include_router(webhooks)
    app.dependency_overrides[current_member] = lambda: Member(
        uuid4(), uuid4(), uuid4(), role, "user_x", "org_x")
    app.state.emails = store
    app.state.email_on = True
    app.state.resend_webhook_secret = SECRET
    for name, value in state.items():
        setattr(app.state, name, value)
    return TestClient(app), store


def test_a_member_reads_and_changes_their_choice() -> None:
    client, _ = build()
    assert client.get("/v1/email-preferences").json() == {
        "occasions": True, "can_receive": True, "sending": True, "address_blocked": False}
    saved = client.put("/v1/email-preferences", json={"occasions": False})
    assert saved.status_code == 200 and saved.json()["occasions"] is False


def test_the_page_can_say_when_no_email_would_arrive() -> None:
    viewer, _ = build(MemberRole.VIEWER, email_on=False)
    answer = viewer.get("/v1/email-preferences").json()
    assert (answer["can_receive"], answer["sending"]) == (False, False)


def test_unsubscribing_needs_only_the_link_and_can_be_repeated() -> None:
    client, store = build()
    for _ in range(2):
        answer = client.post("/v1/email/unsubscribe", json={"token": TOKEN})
        assert answer.status_code == 200
        assert answer.json() == {"kind": "occasions", "business_name": "Noor"}
    assert store.on is False


def test_opening_the_link_changes_nothing() -> None:
    client, store = build()
    assert client.get("/v1/email/unsubscribe", params={"token": TOKEN}).status_code == 405
    assert store.on is True


@pytest.mark.parametrize(("token", "status"), [("x" * 43, 404), ("short", 422),
                                               ("' or 1=1 -- aaaaaaaaaaaaaa", 422)])
def test_an_unknown_link_is_refused(token: str, status: int) -> None:
    client, store = build()
    assert client.post("/v1/email/unsubscribe", json={"token": token}).status_code == status
    assert store.on is True


# Delivery reports ----------------------------------------------------------------------------

def event(kind: str, tags: Any = None, **data: Any) -> str:
    return json.dumps({"type": kind, "created_at": "2026-12-26T09:00:00.000Z", "data": {
        "email_id": "re-1", "to": ["Owner@noor.pk"], "from": "x", "subject": "s",
        "tags": {"reference": str(DELIVERY), "kind": "occasions"} if tags is None else tags,
        **data}})


def post(client: TestClient, body: str, secret: str = SECRET,
         sent: datetime | None = None) -> Any:
    stamp = sent or datetime.now(tz=UTC)
    return client.post("/v1/webhooks/resend", content=body, headers={
        "svix-id": "msg_1", "svix-timestamp": str(int(stamp.timestamp())),
        "svix-signature": Webhook(secret).sign("msg_1", stamp, body)})


@pytest.mark.parametrize(("kind", "data", "outcome", "permanent"), [
    ("email.delivered", {}, "delivered", False),
    ("email.bounced", {"bounce": {"type": "Permanent"}}, "bounced", True),
    ("email.bounced", {"bounce": {"type": "Temporary"}}, "bounced", False),
    ("email.bounced", {}, "bounced", False),
    ("email.suppressed", {"suppressed": {"type": "OnAccountSuppressionList"}}, "bounced", True),
    ("email.complained", {}, "complained", False),
    ("email.failed", {"failed": {"reason": "x"}}, "failed", False),
])
def test_a_report_is_translated(kind: str, data: dict[str, Any], outcome: str,
                                permanent: bool) -> None:
    client, store = build()
    assert post(client, event(kind, **data)).status_code == 200
    [report] = store.reports
    assert (report.delivery_id, report.message_id) == (DELIVERY, "re-1")
    assert (report.outcome, report.permanent) == (outcome, permanent)


def test_tags_are_read_in_both_documented_shapes() -> None:
    client, store = build()
    assert post(client, event("email.delivered", tags=[
        {"name": "reference", "value": str(DELIVERY)}])).status_code == 200
    assert len(store.reports) == 1


@pytest.mark.parametrize("body", [event("email.opened"), event("contact.created"),
                                  event("email.delivered", tags={})])
def test_other_events_are_accepted_and_ignored(body: str) -> None:
    client, store = build()
    assert post(client, body).status_code == 200 and store.reports == []


@pytest.mark.parametrize("body", ["[]", "{}", "nonsense", event("email.delivered", to=[]),
                                  event("email.delivered", tags={"reference": "not-an-id"})])
def test_a_malformed_event_is_refused(body: str) -> None:
    client, store = build()
    answer = post(client, body)
    assert answer.status_code == 400 and answer.json()["code"] == "event_invalid"
    assert store.reports == []


def test_forged_and_old_reports_are_refused() -> None:
    client, store = build()
    other = "whsec_" + base64.b64encode(os.urandom(24)).decode()
    body = event("email.complained")
    for answer in (post(client, body, secret=other),
                   post(client, body, sent=datetime.now(UTC) - timedelta(hours=1)),
                   client.post("/v1/webhooks/resend", content=body)):
        assert answer.status_code == 400 and answer.json()["code"] == "signature_invalid"
    assert store.reports == []


def test_reports_are_unavailable_until_configured() -> None:
    client, _ = build(resend_webhook_secret=None)
    assert post(client, event("email.delivered")).status_code == 503


def test_a_bounce_is_logged_without_the_address(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)
    client, _ = build()
    post(client, event("email.bounced", bounce={"type": "Permanent"}))
    assert "outcome=bounced" in caplog.text and "noor.pk" not in caplog.text.lower()
