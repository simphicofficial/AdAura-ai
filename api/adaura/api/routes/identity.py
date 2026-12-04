"""The signed-in member, their business and its team (FR-001 to FR-005)."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from adaura.adapters.clerk_directory import ClerkDirectory, ClerkDirectoryError
from adaura.adapters.team import TeamStore
from adaura.adapters.tenancy import Member, MemberStore
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import ApiError
from adaura.domain.identity.members import RoleChangeRefused, TeamMember, check_role_change
from adaura.domain.identity.roles import MemberRole, capabilities, clerk_role_key

router = APIRouter(prefix="/v1", tags=["identity"])

RoleName = Literal["owner", "editor", "viewer"]
CurrentMember = Annotated[Member, Depends(current_member)]


class UserOut(BaseModel):
    id: UUID
    email: str | None
    display_name: str | None


class BusinessOut(BaseModel):
    id: UUID
    name: str


class MeResponse(BaseModel):
    user: UserOut
    business: BusinessOut
    role: RoleName
    capabilities: list[str]


class MembershipOut(BaseModel):
    membership_id: UUID
    user_id: UUID
    email: str | None
    display_name: str | None
    role: RoleName
    state: Literal["active", "removed"]
    revision: int


class MembersResponse(BaseModel):
    members: list[MembershipOut]


class RoleChangeRequest(BaseModel):
    role: RoleName
    expected_revision: int = Field(ge=1)


class MembershipResponse(BaseModel):
    membership: MembershipOut


_REFUSALS: dict[str, tuple[int, str]] = {
    "forbidden": (403, "Only an Owner can change member roles."),
    "not_found": (404, "That member was not found in this business."),
    "stale_revision": (409, "This member changed since you loaded it. Refresh and try again."),
    "last_owner": (409, "A business needs at least one Owner. Make someone else Owner first."),
}


def _team(request: Request) -> TeamStore:
    team: TeamStore | None = getattr(request.app.state, "team", None)
    if team is None:
        raise ApiError(503, "identity_unavailable", "Sign-in is not configured for this service.")
    return team


def _out(row: TeamMember) -> MembershipOut:
    return MembershipOut(
        membership_id=row.membership_id,
        user_id=row.user_id,
        email=row.email,
        display_name=row.display_name,
        role=row.role.value,
        state="active" if row.state == "active" else "removed",
        revision=row.revision,
    )


@router.get("/me", response_model=MeResponse)
async def get_me(request: Request, member: CurrentMember) -> MeResponse:
    profile = await _team(request).profile(member)
    return MeResponse(
        user=UserOut(id=profile.user_id, email=profile.email, display_name=profile.display_name),
        business=BusinessOut(id=profile.business_id, name=profile.business_name),
        role=member.role.value,
        capabilities=sorted(capability.value for capability in capabilities(member.role)),
    )


@router.get("/members", response_model=MembersResponse)
async def list_members(request: Request, member: CurrentMember) -> MembersResponse:
    # Every mapped role holds VIEW_WORKSPACE, which is all listing the team needs.
    return MembersResponse(members=[_out(row) for row in await _team(request).members(member)])


@router.patch("/members/{membership_id}", response_model=MembershipResponse)
async def change_member_role(
    request: Request, membership_id: UUID, change: RoleChangeRequest, member: CurrentMember
) -> MembershipResponse:
    team = _team(request)
    new_role = MemberRole(change.role)
    target = await team.membership(member, membership_id)
    try:
        changes = check_role_change(
            member.role,
            target,
            new_role,
            change.expected_revision,
            await team.active_owner_count(member),
        )
    except RoleChangeRefused as refusal:
        status, message = _REFUSALS[refusal.code]
        raise ApiError(status, refusal.code, message) from refusal
    assert target is not None
    if not changes:
        return MembershipResponse(membership=_out(target))

    directory: ClerkDirectory | None = getattr(request.app.state, "clerk_directory", None)
    members: MemberStore | None = getattr(request.app.state, "members", None)
    if directory is None or members is None:
        raise ApiError(503, "identity_unavailable", "Sign-in is not configured for this service.")
    try:
        updated = await directory.update_membership_role(
            member.clerk_org_id, target.clerk_user_id, clerk_role_key(new_role)
        )
    except ClerkDirectoryError as error:
        raise ApiError(
            502, "provider_unavailable", "The role could not be changed right now. Try again."
        ) from error
    # Project now so the response reflects Clerk; the webhook later converges idempotently.
    await members.project(updated)
    refreshed = await team.membership(member, membership_id)
    return MembershipResponse(membership=_out(refreshed or target))
