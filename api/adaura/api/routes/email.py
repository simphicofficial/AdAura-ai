"""A member's email choices, and the link that turns emails off (D56, FR-038).

``POST /v1/email/unsubscribe`` is the one route here without a session: people use it from their
inbox. Its token is 256 random bits known only to one email, and can only turn that kind of
email off for that person and business. Nothing happens on GET, because mail scanners open links.
"""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from adaura.adapters.email_deliveries import OCCASIONS, EmailStore, Preferences
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import READS, WRITES
from adaura.api.errors import ApiError
from adaura.domain.identity.roles import Capability, can

router = APIRouter(prefix="/v1", tags=["email"])
CurrentMember = Annotated[Member, Depends(current_member)]


class EmailPreferencesOut(BaseModel):
    occasions: bool
    # Occasion emails go to Owners and Editors: a Viewer cannot start a campaign.
    can_receive: bool
    # False until an email service is switched on for this installation.
    sending: bool
    # The mailbox refused an email or reported one as spam, so none is sent to it.
    address_blocked: bool


class EmailPreferencesChange(BaseModel):
    occasions: bool


class UnsubscribeRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200, pattern=r"^[A-Za-z0-9_-]+$")


class UnsubscribeResponse(BaseModel):
    kind: str
    business_name: str


def _store(request: Request) -> EmailStore:
    store: Any = getattr(request.app.state, "emails", None)
    if store is None:
        raise ApiError(503, "service_unavailable", "This service is not configured yet.")
    return store


def _out(request: Request, member: Member, found: Preferences) -> EmailPreferencesOut:
    return EmailPreferencesOut(
        occasions=found.occasions, address_blocked=found.address_blocked,
        can_receive=can(member.role, Capability.EDIT_BRAND_AND_DRAFTS),
        sending=bool(getattr(request.app.state, "email_on", False)))


@router.get("/email-preferences", response_model=EmailPreferencesOut, dependencies=READS)
async def get_email_preferences(request: Request, member: CurrentMember) -> EmailPreferencesOut:
    return _out(request, member, await _store(request).preferences(member))


@router.put("/email-preferences", response_model=EmailPreferencesOut, dependencies=WRITES)
async def save_email_preferences(request: Request, change: EmailPreferencesChange,
                                 member: CurrentMember) -> EmailPreferencesOut:
    """Personal state, so allowed in read-only mode."""
    return _out(request, member,
                await _store(request).choose(member, OCCASIONS, change.occasions))


@router.post("/email/unsubscribe", response_model=UnsubscribeResponse)
async def unsubscribe(request: Request, body: UnsubscribeRequest) -> UnsubscribeResponse:
    found = await _store(request).unsubscribe(body.token)
    if found is None:
        raise ApiError(404, "not_found", "That link is not valid.")
    return UnsubscribeResponse(kind=found.kind, business_name=found.business_name)
