from dataclasses import replace
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.clerk_directory import ClerkDirectoryError, ClerkMembership
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.identity import router
from adaura.domain.identity.members import Profile, TeamMember
from adaura.domain.identity.roles import MemberRole

BUSINESS = uuid4()
OTHER_BUSINESS = uuid4()
NOW = datetime(2026, 12, 4, tzinfo=UTC)


def team_member(role: MemberRole, business: UUID = BUSINESS, revision: int = 3) -> TeamMember:
    user = uuid4()
    return TeamMember(
        membership_id=uuid4(),
        business_id=business,
        user_id=user,
        clerk_user_id=f"user_{user.hex[:6]}",
        email=f"{role.value}@example.test",
        display_name=role.value.title(),
        role=role,
        state="active",
        revision=revision,
    )


class FakeTeam:
    def __init__(self, rows: list[TeamMember]) -> None:
        self.rows = rows

    async def profile(self, member: Member) -> Profile:
        return Profile(member.user_id, "me@example.test", "Me", member.business_id, "Noor Threads")

    async def members(self, member: Member) -> list[TeamMember]:
        return [row for row in self.rows if row.business_id == member.business_id]

    async def membership(self, member: Member, membership_id: UUID) -> TeamMember | None:
        return next(
            (
                row
                for row in self.rows
                if row.membership_id == membership_id and row.business_id == member.business_id
            ),
            None,
        )

    async def active_owner_count(self, member: Member) -> int:
        rows = await self.members(member)
        return sum(1 for row in rows if row.role is MemberRole.OWNER and row.state == "active")


class FakeMembers:
    def __init__(self, team: FakeTeam) -> None:
        self.team = team
        self.projected: list[ClerkMembership] = []

    async def project(self, membership: ClerkMembership) -> None:
        self.projected.append(membership)
        role = MemberRole(membership.role_key.removeprefix("org:"))
        self.team.rows = [
            replace(row, role=role, revision=row.revision + 1)
            if row.clerk_user_id == membership.clerk_user_id
            else row
            for row in self.team.rows
        ]


class FakeDirectory:
    def __init__(self, error: bool = False) -> None:
        self.calls: list[tuple[str, str, str]] = []
        self.error = error

    async def update_membership_role(
        self, clerk_org_id: str, clerk_user_id: str, role_key: str
    ) -> ClerkMembership:
        self.calls.append((clerk_org_id, clerk_user_id, role_key))
        if self.error:
            raise ClerkDirectoryError("Timeout")
        return ClerkMembership(
            "orgmem_x", clerk_org_id, "Noor Threads", NOW, clerk_user_id,
            None, None, NOW, role_key, NOW,
        )  # fmt: skip


def build(
    actor_role: MemberRole, rows: list[TeamMember], directory: FakeDirectory | None = None
) -> tuple[TestClient, FakeTeam, FakeMembers, FakeDirectory]:
    team = FakeTeam(rows)
    members = FakeMembers(team)
    directory = directory or FakeDirectory()
    actor = Member(uuid4(), BUSINESS, uuid4(), actor_role, "user_actor", "org_A")
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.team = team
    app.state.members = members
    app.state.clerk_directory = directory
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), team, members, directory


def test_me_returns_business_role_and_capabilities() -> None:
    client, *_ = build(MemberRole.OWNER, [])
    body = client.get("/v1/me").json()
    assert body["business"] == {"id": str(BUSINESS), "name": "Noor Threads"}
    assert body["user"]["email"] == "me@example.test"
    assert body["role"] == "owner"
    assert len(body["capabilities"]) == 7


def test_viewer_can_list_members() -> None:
    rows = [team_member(MemberRole.OWNER), team_member(MemberRole.VIEWER)]
    foreign = team_member(MemberRole.OWNER, OTHER_BUSINESS)
    client, *_ = build(MemberRole.VIEWER, [*rows, foreign])
    response = client.get("/v1/members")
    assert response.status_code == 200
    listed = response.json()["members"]
    assert {m["membership_id"] for m in listed} == {str(r.membership_id) for r in rows}
    assert "clerk_user_id" not in listed[0]


def patch(client: TestClient, target: TeamMember, role: str, revision: int | None = None):  # type: ignore[no-untyped-def]
    return client.patch(
        f"/v1/members/{target.membership_id}",
        json={"role": role, "expected_revision": target.revision if revision is None else revision},
    )


def test_editor_cannot_change_role_403() -> None:
    target = team_member(MemberRole.VIEWER)
    client, _, _, directory = build(MemberRole.EDITOR, [team_member(MemberRole.OWNER), target])
    response = patch(client, target, "editor")
    assert response.status_code == 403 and response.json()["code"] == "forbidden"
    assert directory.calls == []


def test_viewer_cannot_change_role_403() -> None:
    target = team_member(MemberRole.EDITOR)
    client, _, _, directory = build(MemberRole.VIEWER, [team_member(MemberRole.OWNER), target])
    response = patch(client, target, "viewer")
    assert response.status_code == 403 and response.json()["code"] == "forbidden"
    assert directory.calls == []


def test_owner_changes_role() -> None:
    target = team_member(MemberRole.VIEWER)
    client, _, members, directory = build(MemberRole.OWNER, [team_member(MemberRole.OWNER), target])
    response = patch(client, target, "editor")
    assert response.status_code == 200
    assert directory.calls == [("org_A", target.clerk_user_id, "org:editor")]
    assert len(members.projected) == 1
    body = response.json()["membership"]
    assert body["role"] == "editor" and body["revision"] == target.revision + 1


def test_foreign_membership_id_is_404_same_body_as_unknown() -> None:
    foreign = team_member(MemberRole.VIEWER, OTHER_BUSINESS)
    client, _, _, directory = build(MemberRole.OWNER, [team_member(MemberRole.OWNER), foreign])
    foreign_response = patch(client, foreign, "editor")
    unknown_response = patch(client, replace(foreign, membership_id=uuid4()), "editor")
    assert foreign_response.status_code == unknown_response.status_code == 404
    strip = lambda r: {k: v for k, v in r.json().items() if k != "request_id"}  # noqa: E731
    assert (
        strip(foreign_response)
        == strip(unknown_response)
        == {
            "code": "not_found",
            "message": "That member was not found in this business.",
        }
    )
    assert directory.calls == []


def test_stale_revision_is_409() -> None:
    target = team_member(MemberRole.VIEWER)
    client, _, _, directory = build(MemberRole.OWNER, [team_member(MemberRole.OWNER), target])
    response = patch(client, target, "editor", revision=target.revision - 1)
    assert response.status_code == 409 and response.json()["code"] == "stale_revision"
    assert directory.calls == []


def test_last_owner_cannot_be_demoted() -> None:
    owner = team_member(MemberRole.OWNER)
    client, _, _, directory = build(MemberRole.OWNER, [owner, team_member(MemberRole.EDITOR)])
    response = patch(client, owner, "editor")
    assert response.status_code == 409 and response.json()["code"] == "last_owner"
    assert directory.calls == []


def test_owner_demoted_when_another_owner_remains() -> None:
    owner = team_member(MemberRole.OWNER)
    client, _, _, directory = build(MemberRole.OWNER, [owner, team_member(MemberRole.OWNER)])
    assert patch(client, owner, "viewer").status_code == 200
    assert len(directory.calls) == 1


def test_same_role_is_a_no_op() -> None:
    target = team_member(MemberRole.EDITOR)
    client, _, _, directory = build(MemberRole.OWNER, [team_member(MemberRole.OWNER), target])
    response = patch(client, target, "editor")
    assert response.status_code == 200 and response.json()["membership"]["revision"] == 3
    assert directory.calls == []


def test_clerk_failure_is_502_and_nothing_projected() -> None:
    target = team_member(MemberRole.VIEWER)
    client, _, members, _ = build(
        MemberRole.OWNER, [team_member(MemberRole.OWNER), target], FakeDirectory(error=True)
    )
    response = patch(client, target, "editor")
    assert response.status_code == 502 and response.json()["code"] == "provider_unavailable"
    assert members.projected == []


def test_unknown_role_value_is_422() -> None:
    target = team_member(MemberRole.VIEWER)
    client, *_ = build(MemberRole.OWNER, [team_member(MemberRole.OWNER), target])
    assert patch(client, target, "admin").status_code == 422
