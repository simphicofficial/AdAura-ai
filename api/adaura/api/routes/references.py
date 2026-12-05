"""Competitor references for the brand (FR-021 to FR-023)."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from adaura.adapters.references import ReferenceStore
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import EDITORS, READS, WRITES, WritableMember
from adaura.api.errors import ApiError
from adaura.domain.brand.references import (
    FAILURE_MESSAGES,
    MAX_REFERENCES,
    FailureReason,
    ReferenceRefused,
    ReferenceSite,
    ReferenceStatus,
)
from adaura.domain.identity.roles import Capability, can

router = APIRouter(prefix="/v1/brand", tags=["brand"])

CurrentMember = Annotated[Member, Depends(current_member)]


class ReferenceOut(BaseModel):
    id: UUID
    url: str
    position: int
    status: ReferenceStatus
    failure_reason: FailureReason | None
    failure_message: str | None
    retrieved_at: datetime | None
    job_id: UUID | None
    excerpt: str | None


class ReferencesResponse(BaseModel):
    references: list[ReferenceOut]
    max_references: int = MAX_REFERENCES
    can_edit: bool


class SaveReferencesRequest(BaseModel):
    # The form allows three; the API refuses a fourth even when the form is bypassed (FR-021).
    urls: list[Annotated[str, Field(max_length=2048)]] = Field(max_length=MAX_REFERENCES)


_REFUSALS: dict[str, tuple[int, str]] = {
    "forbidden": (403, "Only an Owner or Editor can change competitor references."),
    "too_many": (409, "A brand can keep up to three competitor references."),
    "invalid_url": (422, "Enter a public website address."),
    "not_retryable": (409, "Only a reference that could not be read can be retried."),
    "not_found": (404, "That reference is not available."),
}


def _store(request: Request) -> ReferenceStore:
    store: ReferenceStore | None = getattr(request.app.state, "references", None)
    if store is None:
        raise ApiError(503, "references_unavailable", "References are not available right now.")
    return store


def _out(site: ReferenceSite) -> ReferenceOut:
    return ReferenceOut(
        id=site.id,
        url=site.url,
        position=site.position,
        status=site.status,
        failure_reason=site.failure_reason,
        failure_message=FAILURE_MESSAGES[site.failure_reason] if site.failure_reason else None,
        retrieved_at=site.retrieved_at,
        job_id=site.last_job_id,
        excerpt=site.excerpt,
    )


def _response(sites: list[ReferenceSite], member: Member) -> ReferencesResponse:
    return ReferencesResponse(
        references=[_out(site) for site in sites],
        can_edit=can(member.role, Capability.EDIT_BRAND_AND_DRAFTS),
    )


def _refused(refusal: ReferenceRefused) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    extra: dict[str, object] = {}
    if refusal.code == "invalid_url" and refusal.index is not None:
        extra["field_errors"] = {f"urls.{refusal.index}": message}
    return ApiError(status, refusal.code, message, extra=extra)


@router.get("/references", response_model=ReferencesResponse, dependencies=READS)
async def list_references(request: Request, member: CurrentMember) -> ReferencesResponse:
    return _response(await _store(request).current(member), member)


@router.put("/references", response_model=ReferencesResponse, dependencies=WRITES + EDITORS)
async def save_references(
    request: Request, change: SaveReferencesRequest, member: WritableMember
) -> ReferencesResponse:
    try:
        sites = await _store(request).replace(member, change.urls)
    except ReferenceRefused as refusal:
        raise _refused(refusal) from refusal
    except psycopg.errors.UniqueViolation as error:
        # The database's own limit, reached only by a race the lock should already prevent.
        raise _refused(ReferenceRefused("too_many")) from error
    return _response(sites, member)


@router.post("/references/{reference_id}/retry", response_model=ReferenceOut,
             dependencies=WRITES + EDITORS)
async def retry_reference(
    request: Request, reference_id: UUID, member: WritableMember
) -> ReferenceOut:
    try:
        return _out(await _store(request).retry(member, reference_id))
    except ReferenceRefused as refusal:
        raise _refused(refusal) from refusal
