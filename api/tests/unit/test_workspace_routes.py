"""Workspace summary, billing usage and notifications."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_identity_routes import FakeTeam, team_member

from adaura.adapters.notifications import Notification
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.billing import router as billing_router
from adaura.api.routes.workspace import router
from adaura.domain.billing.entitlements import Entitlement, EntitlementSource, Usage, WriteMode
from adaura.domain.identity.roles import MemberRole

PLAN = Entitlement("sandbox_starter", "SANDBOX TEST Starter", 3, 1, WriteMode.FULL,
                   EntitlementSource.SUBSCRIPTION)


class Entitlements:
    async def current(self, member: Member) -> Entitlement:
        return PLAN

    async def usage(self, member: Member) -> Usage:
        return Usage(PLAN, 1, 0, 90, 50, 250)


class Notifications:
    def __init__(self, recipient: UUID) -> None:
        self.rows = {
            n.id: (recipient, n) for n in (
                Notification(uuid4(), "job_succeeded", "Done", None, None, None,
                             datetime.now(UTC), None),
            )
        }

    def _mine(self, member: Member) -> list[Notification]:
        return [n for owner, n in self.rows.values() if owner == member.user_id]

    async def list(self, member: Member, unread_only: bool, limit: int) -> list[Notification]:
        return [n for n in self._mine(member) if not unread_only or n.read_at is None][:limit]

    async def mark_read(self, member: Member, notification_id: UUID) -> Notification | None:
        found = next((n for n in self._mine(member) if n.id == notification_id), None)
        if found is None:
            return None
        updated = Notification(*[*vars(found).values()][:-1], datetime.now(UTC))
        self.rows[notification_id] = (member.user_id, updated)
        return updated

    async def unread_count(self, member: Member) -> int:
        return sum(1 for n in self._mine(member) if n.read_at is None)


class Events:
    async def last_sequence(self, member: Member) -> int:
        return 42


def build(role: MemberRole = MemberRole.VIEWER) -> tuple[TestClient, Member, Notifications]:
    row = team_member(role)
    me = Member(row.user_id, row.business_id, row.membership_id, role, row.clerk_user_id, "o")
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.include_router(billing_router)
    notes = Notifications(me.user_id)
    app.state.team = FakeTeam([row])
    app.state.entitlements = Entitlements()
    app.state.notifications = notes
    app.state.events = Events()
    app.dependency_overrides[current_member] = lambda: me
    return TestClient(app), me, notes


def test_workspace_summarises_role_plan_usage_and_cursor() -> None:
    client, me, _ = build()
    body = client.get("/v1/workspace").json()
    assert body["business_id"] == str(me.business_id) and body["role"] == "viewer"
    assert body["usage"]["plan"]["code"] == "sandbox_starter"
    assert body["usage"]["campaign_slots_used"] == 1 and body["usage"]["top_up_credits"] == 50
    assert body["unread_notifications"] == 1 and body["last_event_id"] == 42
    assert "authorize_spend" not in body["capabilities"]


def test_billing_usage_is_visible_to_every_member() -> None:
    client, _, _ = build(MemberRole.VIEWER)
    billing = client.get("/v1/billing/usage").json()
    assert (billing["monthly_credits"], billing["monthly_credits_granted"]) == (90, 250)


def test_notifications_are_listed_and_marked_read_once() -> None:
    client, _, _ = build()
    listed = client.get("/v1/notifications", params={"unread_only": True}).json()
    note_id = listed["notifications"][0]["id"]
    marked = client.patch(f"/v1/notifications/{note_id}", json={"read": True})
    assert marked.status_code == 200 and marked.json()["read_at"] is not None
    assert client.get("/v1/notifications", params={"unread_only": True}).json() == {
        "notifications": []
    }


def test_someone_elses_notification_is_404() -> None:
    client, _, _ = build()
    response = client.patch(f"/v1/notifications/{uuid4()}", json={"read": True})
    assert response.status_code == 404
    assert client.patch(f"/v1/notifications/{uuid4()}", json={"read": False}).status_code == 422


def test_unconfigured_stores_answer_503() -> None:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.dependency_overrides[current_member] = lambda: build()[1]
    assert TestClient(app).get("/v1/workspace").status_code == 503
