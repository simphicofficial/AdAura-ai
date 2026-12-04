import asyncio
import base64
import json
import os
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from svix.webhooks import Webhook

from adaura.adapters.clerk_inbox import ProjectionIncomplete, apply_projections
from adaura.api.errors import install_error_handlers
from adaura.api.routes.webhooks import router
from adaura.domain.identity.clerk_events import (
    MembershipProjection,
    OrganizationProjection,
    ProjectionCall,
    UserProjection,
)
from adaura.domain.identity.roles import MemberRole

SECRET = "whsec_" + base64.b64encode(os.urandom(24)).decode()
NOW = datetime(2026, 12, 4, tzinfo=UTC)


class FakeInbox:
    def __init__(self, error: Exception | None = None) -> None:
        self.received: list[tuple[str, str, datetime, dict[str, Any], list[ProjectionCall]]] = []
        self.error = error

    async def receive(
        self,
        event_id: str,
        event_type: str,
        occurred_at: datetime,
        payload: dict[str, Any],
        calls: list[ProjectionCall],
    ) -> None:
        if self.error is not None:
            raise self.error
        self.received.append((event_id, event_type, occurred_at, payload, calls))


def client(inbox: FakeInbox | None, secret: str | None = SECRET) -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.clerk_inbox = inbox
    app.state.clerk_webhook_secret = secret
    return TestClient(app)


def signed(body: str, msg_id: str = "msg_1", secret: str = SECRET) -> dict[str, str]:
    stamp = datetime.now(tz=UTC)
    return {
        "svix-id": msg_id,
        "svix-timestamp": str(int(stamp.timestamp())),
        "svix-signature": Webhook(secret).sign(msg_id, stamp, body),
        "content-type": "application/json",
    }


def org_event() -> str:
    ms = int(NOW.timestamp() * 1000)
    return json.dumps(
        {
            "type": "organization.created",
            "object": "event",
            "timestamp": ms,
            "data": {"id": "org_1", "name": "Noor", "updated_at": ms},
        }
    )


def test_signed_event_is_received_with_projections() -> None:
    inbox = FakeInbox()
    body = org_event()
    response = client(inbox).post("/v1/webhooks/clerk", content=body, headers=signed(body))
    assert response.status_code == 204
    [(event_id, event_type, occurred_at, payload, calls)] = inbox.received
    assert (event_id, event_type, occurred_at) == ("msg_1", "organization.created", NOW)
    assert payload == json.loads(body)
    assert calls == [OrganizationProjection("org_1", "Noor", NOW, deleted=False)]


def test_bad_signature_is_rejected_and_nothing_persisted() -> None:
    inbox = FakeInbox()
    body = org_event()
    other = "whsec_" + base64.b64encode(os.urandom(24)).decode()
    response = client(inbox).post(
        "/v1/webhooks/clerk", content=body, headers=signed(body, secret=other)
    )
    assert response.status_code == 400
    assert response.json()["code"] == "signature_invalid"
    assert inbox.received == []


def test_tampered_body_is_rejected() -> None:
    inbox = FakeInbox()
    body = org_event()
    headers = signed(body)
    response = client(inbox).post(
        "/v1/webhooks/clerk", content=body.replace("Noor", "Evil"), headers=headers
    )
    assert response.status_code == 400
    assert inbox.received == []


def test_missing_signature_headers_are_rejected() -> None:
    inbox = FakeInbox()
    response = client(inbox).post("/v1/webhooks/clerk", content=org_event())
    assert response.status_code == 400
    assert response.json()["code"] == "signature_invalid"


def test_unconfigured_webhooks_are_unavailable() -> None:
    body = org_event()
    for app_client in (client(None), client(FakeInbox(), secret=None)):
        response = app_client.post("/v1/webhooks/clerk", content=body, headers=signed(body))
        assert response.status_code == 503
        assert response.json()["code"] == "webhooks_unavailable"


def test_incomplete_projection_asks_for_redelivery() -> None:
    body = org_event()
    response = client(FakeInbox(ProjectionIncomplete("orgmem_1"))).post(
        "/v1/webhooks/clerk", content=body, headers=signed(body)
    )
    assert response.status_code == 500
    assert response.json()["code"] == "projection_incomplete"


class FakeCursor:
    def __init__(self, row: tuple[Any, ...] | None) -> None:
        self.row = row

    async def fetchone(self) -> tuple[Any, ...] | None:
        return self.row


class FakeConn:
    def __init__(self, membership_result: Any) -> None:
        self.sql: list[tuple[str, tuple[Any, ...]]] = []
        self.membership_result = membership_result

    async def execute(self, sql: str, params: tuple[Any, ...] = ()) -> FakeCursor:
        self.sql.append((sql, params))
        if "project_clerk_membership" in sql:
            return FakeCursor((self.membership_result,))
        return FakeCursor(("some-id",))


def run_apply(conn: FakeConn, calls: list[ProjectionCall]) -> None:
    asyncio.run(apply_projections(conn, calls))  # type: ignore[arg-type]


def test_apply_projections_calls_each_function_in_order() -> None:
    conn = FakeConn("mem-id")
    run_apply(
        conn,
        [
            UserProjection("user_A", "a@example.test", "A", NOW, deleted=False),
            OrganizationProjection("org_1", "Noor", NOW, deleted=False),
            MembershipProjection("orgmem_1", "org_1", "user_A", MemberRole.OWNER, NOW, False),
        ],
    )
    assert [sql.split("(")[0] for sql, _ in conn.sql] == [
        "select adaura.project_clerk_user",
        "select adaura.project_clerk_organization",
        "select adaura.project_clerk_membership",
    ]
    assert conn.sql[2][1] == ("orgmem_1", "org_1", "user_A", "owner", NOW, False)


def test_active_membership_without_local_rows_is_incomplete() -> None:
    conn = FakeConn(None)
    call = MembershipProjection("orgmem_1", "org_1", "user_A", MemberRole.EDITOR, NOW, False)
    with pytest.raises(ProjectionIncomplete):
        run_apply(conn, [call])


def test_removed_membership_without_local_rows_is_done() -> None:
    conn = FakeConn(None)
    call = MembershipProjection("orgmem_1", "org_1", "user_A", None, NOW + timedelta(1), True)
    run_apply(conn, [call])
    assert conn.sql[0][1][3] is None
