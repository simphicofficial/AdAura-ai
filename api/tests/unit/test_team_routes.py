"""Owner-managed invitations and member removal (FR-004, FR-005)."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_idempotency import FakeKeys
from test_identity_routes import BUSINESS, OTHER_BUSINESS, FakeTeam, team_member

from adaura.adapters.clerk_directory import ClerkDirectoryError, ClerkInvitation
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.identity import router
from adaura.domain.billing.entitlements import (
    NO_PLAN,
    Entitlement,
    EntitlementSource,
    Usage,
    WriteMode,
)
from adaura.domain.identity.invitations import Invitation
from adaura.domain.identity.members import TeamMember
from adaura.domain.identity.roles import MemberRole


class Team(FakeTeam):
    async def mark_removed(self, member: Member, target: TeamMember) -> None:
        self.rows = [replace(r, state="removed", revision=r.revision + 1)
                     if r.membership_id == target.membership_id else r for r in self.rows]


class FakeInvitations:
    def __init__(self) -> None:
        self.rows: dict[UUID, tuple[UUID, Invitation]] = {}

    def _mine(self, member: Member) -> list[Invitation]:
        return [i for b, i in self.rows.values() if b == member.business_id]

    async def list(self, member: Member) -> list[Invitation]:
        return self._mine(member)

    async def get(self, member: Member, invitation_id: UUID) -> Invitation | None:
        return next((i for i in self._mine(member) if i.id == invitation_id), None)

    async def reserve(self, member: Member, email: str, role: MemberRole) -> Invitation:
        row = Invitation(uuid4(), email, role, "pending", None, member.user_id,
                         datetime.now(UTC))
        self.rows[row.id] = (member.business_id, row)
        return row

    async def attach(self, member: Member, invitation_id: UUID, clerk_id: str) -> Invitation:
        business, row = self.rows[invitation_id]
        self.rows[invitation_id] = (business, replace(row, clerk_invitation_id=clerk_id))
        return self.rows[invitation_id][1]

    async def set_state(self, member: Member, invitation_id: UUID, state: str) -> None:
        business, row = self.rows[invitation_id]
        self.rows[invitation_id] = (business, replace(row, state=state))  # type: ignore[arg-type]

    async def discard(self, member: Member, invitation_id: UUID) -> None:
        await self.set_state(member, invitation_id, "revoked")


class Directory:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.calls: list[tuple[str, ...]] = []

    async def create_invitation(self, org: str, inviter: str, email: str,
                                role: str) -> ClerkInvitation:
        if self.fail:
            raise ClerkDirectoryError("down")
        self.calls.append(("invite", email, role))
        return ClerkInvitation(f"orginv_{len(self.calls)}", email, "pending")

    async def revoke_invitation(self, org: str, invitation_id: str, requester: str) -> None:
        self.calls.append(("revoke", invitation_id))

    async def delete_membership(self, org: str, user: str) -> None:
        if self.fail:
            raise ClerkDirectoryError("down")
        self.calls.append(("delete", user))


class Entitlements:
    def __init__(self, entitlement: Entitlement) -> None:
        self.entitlement = entitlement

    async def current(self, member: Member) -> Entitlement:
        return self.entitlement

    async def usage(self, member: Member) -> Usage:
        return Usage(self.entitlement, 0, 0, 0, 0, 0)


def actor(row: TeamMember) -> Member:
    return Member(row.user_id, row.business_id, row.membership_id, row.role,
                  row.clerk_user_id, "org_1")


def build(role: MemberRole = MemberRole.OWNER, *, extra: list[TeamMember] | None = None,
          fail: bool = False, entitlement: Entitlement = NO_PLAN) -> dict[str, Any]:
    me = team_member(role)
    team = Team([me, *(extra or [])])
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.team = team
    app.state.invitations = FakeInvitations()
    app.state.clerk_directory = Directory(fail)
    app.state.entitlements = Entitlements(entitlement)
    app.state.idempotency = FakeKeys()
    app.dependency_overrides[current_member] = lambda: actor(me)
    return {"client": TestClient(app), "team": team, "app": app, "me": me}


def invite(client: TestClient, email: str = "New@Example.test", key: str = "k1",
           role: str = "editor") -> Any:
    return client.post("/v1/invitations", json={"email": email, "role": role},
                       headers={"Idempotency-Key": key})


def test_owner_invites_and_sees_the_pending_invitation() -> None:
    env = build()
    response = invite(env["client"])
    assert response.status_code == 201
    assert response.json()["invitation"]["email"] == "new@example.test"
    assert env["app"].state.clerk_directory.calls == [("invite", "new@example.test", "org:editor")]
    listed = env["client"].get("/v1/invitations").json()["invitations"]
    assert [i["state"] for i in listed] == ["pending"]


@pytest.mark.parametrize("role", [MemberRole.EDITOR, MemberRole.VIEWER])
def test_only_an_owner_invites_or_lists(role: MemberRole) -> None:
    client = build(role)["client"]
    assert invite(client).status_code == 403
    assert client.get("/v1/invitations").status_code == 403


def test_duplicate_or_existing_people_are_refused() -> None:
    env = build()
    assert invite(env["client"], key="a").status_code == 201
    again = invite(env["client"], key="b")
    assert again.status_code == 409 and again.json()["code"] == "already_invited"
    member_email = env["me"].email
    assert invite(env["client"], email=member_email, key="c").json()["code"] == "already_member"
    assert invite(env["client"], email="not-an-email", key="d").status_code == 422


def test_a_retried_invitation_sends_once() -> None:
    env = build()
    first = invite(env["client"])
    second = invite(env["client"])
    assert first.json() == second.json()
    assert len(env["app"].state.clerk_directory.calls) == 1


def test_a_clerk_failure_leaves_no_pending_invitation() -> None:
    env = build(fail=True)
    assert invite(env["client"]).status_code == 502
    assert env["client"].get("/v1/invitations").json()["invitations"][0]["state"] == "revoked"
    env["app"].state.clerk_directory.fail = False
    assert invite(env["client"], key="k2").status_code == 201


def test_read_only_blocks_invitations() -> None:
    read_only = Entitlement("p", "P", 1, 1, WriteMode.READ_ONLY, EntitlementSource.SUBSCRIPTION)
    response = invite(build(entitlement=read_only)["client"])
    assert response.status_code == 403 and response.json()["code"] == "read_only"


def test_owner_revokes_a_pending_invitation_once() -> None:
    env = build()
    created = invite(env["client"]).json()["invitation"]
    response = env["client"].delete(f"/v1/invitations/{created['id']}")
    assert response.status_code == 200 and response.json()["invitation"]["state"] == "revoked"
    assert env["client"].delete(f"/v1/invitations/{created['id']}").status_code == 404


def test_accepted_and_expired_invitations_are_derived() -> None:
    env = build()
    store: FakeInvitations = env["app"].state.invitations
    me: TeamMember = env["me"]
    joined = Invitation(uuid4(), me.email or "", MemberRole.VIEWER, "pending", "x", None,
                        datetime.now(UTC))
    old = Invitation(uuid4(), "old@example.test", MemberRole.VIEWER, "pending", "y", None,
                     datetime.now(UTC) - timedelta(days=31))
    store.rows = {joined.id: (BUSINESS, joined), old.id: (BUSINESS, old)}
    states = {i["email"]: i["state"]
              for i in env["client"].get("/v1/invitations").json()["invitations"]}
    assert states == {me.email: "accepted", "old@example.test": "expired"}


def remove(client: TestClient, target: TeamMember, revision: int | None = None) -> Any:
    return client.delete(f"/v1/members/{target.membership_id}",
                         params={"expected_revision": revision or target.revision})


def test_owner_removes_a_member() -> None:
    editor = team_member(MemberRole.EDITOR)
    env = build(extra=[editor])
    response = remove(env["client"], editor)
    assert response.status_code == 200 and response.json()["membership"]["state"] == "removed"
    assert ("delete", editor.clerk_user_id) in env["app"].state.clerk_directory.calls


def test_removal_refusals() -> None:
    editor = team_member(MemberRole.EDITOR)
    foreign = team_member(MemberRole.EDITOR, business=OTHER_BUSINESS)
    env = build(extra=[editor, foreign])
    assert remove(env["client"], editor, revision=1).json()["code"] == "stale_revision"
    assert remove(env["client"], foreign).status_code == 404
    assert remove(env["client"], env["me"]).json()["code"] == "last_owner"
    assert remove(build(MemberRole.EDITOR, extra=[editor])["client"], editor).status_code == 403


def test_removal_is_allowed_while_read_only_and_reports_clerk_failure() -> None:
    editor = team_member(MemberRole.EDITOR)
    read_only = Entitlement("p", "P", 1, 1, WriteMode.READ_ONLY, EntitlementSource.SUBSCRIPTION)
    assert remove(build(extra=[editor], entitlement=read_only)["client"], editor).status_code == 200
    failing = build(extra=[editor], fail=True)
    assert remove(failing["client"], editor).status_code == 502
    assert failing["team"].rows[1].state == "active"
