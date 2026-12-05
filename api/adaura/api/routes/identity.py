"""The signed-in member, their business and its team (FR-001 to FR-005)."""

from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.clerk_directory import ClerkDirectory, ClerkDirectoryError
from adaura.adapters.invitations import InvitationStore
from adaura.adapters.team import TeamStore
from adaura.adapters.tenancy import Member, MemberStore
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import (
    OWNERS,
    READS,
    WRITES,
    WritableMember,
    run_idempotent,
)
from adaura.api.errors import ApiError
from adaura.domain.identity.invitations import (
    Invitation,
    TeamChangeRefused,
    check_invitation,
    check_removal,
    check_revocation,
    effective_state,
)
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

_TEAM_REFUSALS: dict[str, tuple[int, str]] = {
    "forbidden": (403, "Only an Owner can manage the team."),
    "invalid_email": (422, "Enter a valid email address."),
    "already_member": (409, "That person is already a member of this business."),
    "already_invited": (409, "That person already has a pending invitation."),
    "not_found": (404, "That was not found in this business."),
    "stale_revision": (409, "This member changed since you loaded it. Refresh and try again."),
    "last_owner": (409, "A business needs at least one Owner. Make someone else Owner first."),
}


def _refused(refusal: TeamChangeRefused) -> ApiError:
    status, message = _TEAM_REFUSALS[refusal.code]
    return ApiError(status, refusal.code, message)


def _unavailable() -> ApiError:
    return ApiError(503, "identity_unavailable", "Sign-in is not configured for this service.")


def _directory(request: Request) -> ClerkDirectory:
    directory: ClerkDirectory | None = getattr(request.app.state, "clerk_directory", None)
    if directory is None:
        raise _unavailable()
    return directory


def _invitations(request: Request) -> InvitationStore:
    store: InvitationStore | None = getattr(request.app.state, "invitations", None)
    if store is None:
        raise _unavailable()
    return store


InvitationStateName = Literal["pending", "accepted", "revoked", "expired"]


class InvitationOut(BaseModel):
    id: UUID
    email: str
    role: RoleName
    state: InvitationStateName
    created_at: datetime


class InvitationsResponse(BaseModel):
    invitations: list[InvitationOut]


class InvitationResponse(BaseModel):
    invitation: InvitationOut


class InviteRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    role: RoleName


def _invitation_out(row: Invitation, state: InvitationStateName | None = None) -> InvitationOut:
    return InvitationOut(id=row.id, email=row.email, role=row.role.value,
                         state=state or row.state, created_at=row.created_at)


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


@router.get("/me", response_model=MeResponse, dependencies=READS)
async def get_me(request: Request, member: CurrentMember) -> MeResponse:
    profile = await _team(request).profile(member)
    return MeResponse(
        user=UserOut(id=profile.user_id, email=profile.email, display_name=profile.display_name),
        business=BusinessOut(id=profile.business_id, name=profile.business_name),
        role=member.role.value,
        capabilities=sorted(capability.value for capability in capabilities(member.role)),
    )


@router.get("/members", response_model=MembersResponse, dependencies=READS)
async def list_members(request: Request, member: CurrentMember) -> MembersResponse:
    # Every mapped role holds VIEW_WORKSPACE, which is all listing the team needs.
    return MembersResponse(members=[_out(row) for row in await _team(request).members(member)])


@router.patch("/members/{membership_id}", response_model=MembershipResponse,
              dependencies=WRITES + OWNERS)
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


@router.delete("/members/{membership_id}", response_model=MembershipResponse,
               dependencies=WRITES + OWNERS)
async def remove_member(
    request: Request,
    membership_id: UUID,
    member: CurrentMember,
    expected_revision: Annotated[int, Query(ge=1)],
) -> MembershipResponse:
    """Owner removes a member (FR-005). Allowed in read-only mode: it only reduces access."""
    team = _team(request)
    target = await team.membership(member, membership_id)
    try:
        check_removal(member.role, target, expected_revision, await team.active_owner_count(member))
    except TeamChangeRefused as refusal:
        raise _refused(refusal) from refusal
    assert target is not None
    try:
        await _directory(request).delete_membership(member.clerk_org_id, target.clerk_user_id)
    except ClerkDirectoryError as error:
        raise ApiError(
            502, "provider_unavailable", "The member could not be removed right now. Try again."
        ) from error
    await team.mark_removed(member, target)
    refreshed = await team.membership(member, membership_id)
    return MembershipResponse(membership=_out(refreshed or target))


@router.get("/invitations", response_model=InvitationsResponse, dependencies=READS + OWNERS)
async def list_invitations(request: Request, member: CurrentMember) -> InvitationsResponse:
    rows = await _invitations(request).list(member)
    members = await _team(request).members(member)
    now = datetime.now(UTC)
    return InvitationsResponse(
        invitations=[_invitation_out(r, effective_state(r, members, now)) for r in rows]
    )


@router.post("/invitations", status_code=201, response_model=InvitationResponse,
             dependencies=WRITES + OWNERS)
async def create_invitation(
    request: Request, invite: InviteRequest, member: WritableMember
) -> JSONResponse:
    """Owner invites someone by email (FR-004). Send ``Idempotency-Key``."""
    store, team = _invitations(request), _team(request)

    async def handler() -> tuple[int, object]:
        members = await team.members(member)
        now = datetime.now(UTC)
        pending = [r for r in await store.list(member)
                   if effective_state(r, members, now) == "pending"]
        try:
            email = check_invitation(member.role, invite.email, members, pending)
        except TeamChangeRefused as refusal:
            raise _refused(refusal) from refusal
        directory = _directory(request)
        role = MemberRole(invite.role)
        reserved = await store.reserve(member, email, role)
        try:
            created = await directory.create_invitation(
                member.clerk_org_id, member.clerk_user_id, email, clerk_role_key(role)
            )
        except ClerkDirectoryError as error:
            await store.discard(member, reserved.id)
            raise ApiError(
                502, "provider_unavailable", "The invitation could not be sent. Try again."
            ) from error
        saved = await store.attach(member, reserved.id, created.id)
        return 201, InvitationResponse(invitation=_invitation_out(saved))

    return await run_idempotent(request, member, "invitations.create", invite, handler)


@router.delete("/invitations/{invitation_id}", response_model=InvitationResponse,
               dependencies=WRITES + OWNERS)
async def revoke_invitation(
    request: Request, invitation_id: UUID, member: CurrentMember
) -> InvitationResponse:
    """Owner withdraws a pending invitation. Allowed in read-only mode: it only reduces access."""
    store = _invitations(request)
    found = await store.get(member, invitation_id)
    members = await _team(request).members(member)
    if found is not None and effective_state(found, members, datetime.now(UTC)) != "pending":
        found = None
    try:
        invitation = check_revocation(member.role, found)
    except TeamChangeRefused as refusal:
        raise _refused(refusal) from refusal
    if invitation.clerk_invitation_id:
        try:
            await _directory(request).revoke_invitation(
                member.clerk_org_id, invitation.clerk_invitation_id, member.clerk_user_id
            )
        except ClerkDirectoryError as error:
            raise ApiError(
                502, "provider_unavailable", "The invitation could not be withdrawn. Try again."
            ) from error
    await store.set_state(member, invitation.id, "revoked")
    return InvitationResponse(invitation=_invitation_out(invitation, "revoked"))
