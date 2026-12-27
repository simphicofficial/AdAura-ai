"""A campaign's selected model and its fittings (FR-042, D2, D35).

A campaign that shows the garment on a model selects one, generates a fitting of its main
product image on that model (a paid background job) and has an Owner or Editor accept or
reject the result. A product-only campaign skips the step: its readiness is ready and the
writes here answer 409 ``not_on_model``.
"""

from datetime import datetime
from typing import Annotated, Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.fittings import FittingStore, Overview
from adaura.adapters.quotes import PaidRefused
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import (
    APPROVERS,
    DECISIONS,
    EDITORS,
    GENERATIONS,
    READS,
    WRITES,
    WritableMember,
    run_idempotent,
)
from adaura.api.errors import ApiError
from adaura.api.paid import paid_gate, paid_refused
from adaura.api.routes.models import ModelOut, model_out, model_refused
from adaura.domain.ai_models import AiJob
from adaura.domain.creative.fitting import Decision, Fitting, FittingRefused, FittingStatus
from adaura.domain.creative.models import ModelRefused, failure_message
from adaura.domain.identity.roles import Capability, can

router = APIRouter(prefix="/v1", tags=["fittings"])

CurrentMember = Annotated[Member, Depends(current_member)]


class FittingOut(BaseModel):
    id: UUID
    campaign_id: UUID
    model_id: UUID
    product_asset_id: UUID
    status: FittingStatus
    result_asset_id: UUID | None
    failure_code: str | None
    failure_message: str | None
    job_id: UUID
    decided_by: UUID | None
    decided_at: datetime | None
    revision: int
    created_at: datetime


class FittingItemOut(FittingOut):
    # Made from the campaign's current model and main image. Only such a fitting can be
    # accepted.
    matches_campaign: bool


class ReadinessOut(BaseModel):
    """What content generation still needs from this step."""

    ready: bool
    missing: list[str]
    accepted_fitting_id: UUID | None


class FittingsOut(BaseModel):
    campaign_id: UUID
    campaign_revision: int
    presentation_mode: str
    model: ModelOut | None
    primary_asset_id: UUID | None
    fittings: list[FittingItemOut]
    readiness: ReadinessOut
    can_edit: bool
    can_decide: bool


class SelectModelRequest(BaseModel):
    # None clears the selection.
    model_id: UUID | None
    expected_revision: Annotated[int, Field(ge=1)]


class RequestFittingRequest(BaseModel):
    # The rate version from the quote. When sent, a changed rate is refused, not charged.
    rate_version: Annotated[int | None, Field(ge=1)] = None


class RequestFittingOut(BaseModel):
    fitting: FittingOut
    job_id: UUID


class FittingDecisionRequest(BaseModel):
    decision: Decision
    expected_revision: Annotated[int, Field(ge=1)]


_REFUSALS: dict[str, tuple[int, str]] = {
    "not_found": (404, "That item is not available."),
    "not_on_model": (409, "This campaign shows the product without a model."),
    "fitting_inputs_missing": (409, "Select a model and a main product image first."),
    "fitting_in_progress": (409, "A fitting is already being generated for this campaign."),
    "content_locked": (409, "The campaign's content can no longer be changed."),
    "already_decided": (409, "This fitting was already decided."),
    "fitting_stale": (409, "The model or the main product image changed. "
                           "Request a new fitting."),
    "not_decidable": (409, "This fitting has no result to decide on."),
    "stale_revision": (409, "This changed since you loaded it. Reload and try again."),
    "forbidden": (403, "Your role does not allow this."),
    "generation_in_progress": (409, "Content is being generated for this campaign. "
                                     "Change this when it is ready."),
}


def _store(request: Request) -> FittingStore:
    store: FittingStore | None = getattr(request.app.state, "fittings", None)
    if store is None:
        raise ApiError(503, "fittings_unavailable", "Fittings are not available right now.")
    return store


def _refused(refusal: FittingRefused) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    extra: dict[str, Any] = {"missing": list(refusal.missing)} if refusal.missing else {}
    return ApiError(status, refusal.code, message, extra=extra)


def _raced(error: psycopg.errors.Error) -> ApiError | None:
    """The database's own rules, reached only by a race the campaign lock should prevent."""
    if error.sqlstate == "AD006":
        return _refused(FittingRefused("content_locked"))
    if error.sqlstate == "23505":
        return _refused(FittingRefused("fitting_in_progress"))
    if error.sqlstate in ("23514", "23503"):
        return _refused(FittingRefused("fitting_inputs_missing"))
    return None


def _fitting_out(fitting: Fitting) -> FittingOut:
    return FittingOut(
        id=fitting.id,
        campaign_id=fitting.campaign_id,
        model_id=fitting.model_id,
        product_asset_id=fitting.product_asset_id,
        status=fitting.status,
        result_asset_id=fitting.result_asset_id,
        failure_code=fitting.failure_code,
        failure_message=failure_message(fitting.failure_code),
        job_id=fitting.job_id,
        decided_by=fitting.decided_by,
        decided_at=fitting.decided_at,
        revision=fitting.revision,
        created_at=fitting.created_at,
    )


def _overview_out(overview: Overview, member: Member) -> FittingsOut:
    inputs = overview.inputs
    ready = overview.readiness
    fingerprint = inputs.fingerprint
    return FittingsOut(
        campaign_id=overview.campaign_id,
        campaign_revision=inputs.revision,
        presentation_mode=inputs.mode,
        model=model_out(inputs.model) if inputs.model else None,
        primary_asset_id=inputs.primary_image,
        fittings=[
            FittingItemOut(**_fitting_out(f).model_dump(),
                           matches_campaign=(fingerprint is not None
                                             and f.input_fingerprint == fingerprint))
            for f in overview.fittings
        ],
        readiness=ReadinessOut(ready=ready.ready, missing=list(ready.missing),
                               accepted_fitting_id=ready.accepted_fitting_id),
        can_edit=inputs.editable and can(member.role, Capability.EDIT_BRAND_AND_DRAFTS),
        can_decide=inputs.editable and can(member.role, Capability.APPROVE_PLAN_AND_CONTENT),
    )


@router.put("/campaigns/{campaign_id}/model", response_model=FittingsOut,
            dependencies=WRITES + EDITORS)
async def select_campaign_model(request: Request, campaign_id: UUID,
                                change: SelectModelRequest,
                                member: WritableMember) -> FittingsOut:
    """Select the campaign's model, or clear it. Fittings made with another model are
    superseded."""
    try:
        overview = await _store(request).select_model(member, campaign_id, change.model_id,
                                                      change.expected_revision)
    except FittingRefused as refusal:
        raise _refused(refusal) from refusal
    except ModelRefused as refusal:
        raise model_refused(refusal) from refusal
    except psycopg.errors.Error as error:
        if error.sqlstate == "23514":
            raise model_refused(ModelRefused("model_not_ready")) from error
        raced = _raced(error)
        if raced is None:
            raise
        raise raced from error
    return _overview_out(overview, member)


@router.post("/campaigns/{campaign_id}/fittings", response_model=RequestFittingOut,
             status_code=202, dependencies=GENERATIONS + EDITORS)
async def request_fitting(request: Request, campaign_id: UUID, wanted: RequestFittingRequest,
                          member: WritableMember) -> JSONResponse:
    """Generate a fitting of the main product image on the selected model. Credits are held
    before any work starts."""
    store = _store(request)

    async def handler() -> tuple[int, RequestFittingOut]:
        gate = paid_gate(request, wanted.rate_version, AiJob.FITTING)
        try:
            fitting, job_id = await store.request(member, campaign_id, gate)
        except FittingRefused as refusal:
            raise _refused(refusal) from refusal
        except PaidRefused as refusal:
            raise paid_refused(refusal) from refusal
        except psycopg.errors.Error as error:
            raced = _raced(error)
            if raced is None:
                raise
            raise raced from error
        return 202, RequestFittingOut(fitting=_fitting_out(fitting), job_id=job_id)

    payload = {"campaign_id": str(campaign_id), **wanted.model_dump()}
    return await run_idempotent(request, member, "fittings.request", payload, handler)


@router.get("/campaigns/{campaign_id}/fittings", response_model=FittingsOut,
            dependencies=READS)
async def list_fittings(request: Request, campaign_id: UUID,
                        member: CurrentMember) -> FittingsOut:
    """The selected model, the main product image, the fittings newest first, and what is
    still missing before content can be generated."""
    overview = await _store(request).overview(member, campaign_id)
    if overview is None:
        raise _refused(FittingRefused("not_found"))
    return _overview_out(overview, member)


@router.post("/campaigns/{campaign_id}/fittings/{fitting_id}/decision",
             response_model=FittingOut, dependencies=DECISIONS + APPROVERS)
async def decide_fitting(request: Request, campaign_id: UUID, fitting_id: UUID,
                         choice: FittingDecisionRequest,
                         member: WritableMember) -> JSONResponse:
    """Accept or reject a generated fitting. Accepting replaces an earlier accepted one."""
    store = _store(request)

    async def handler() -> tuple[int, FittingOut]:
        try:
            fitting = await store.decide(member, campaign_id, fitting_id, choice.decision,
                                         choice.expected_revision)
        except FittingRefused as refusal:
            raise _refused(refusal) from refusal
        return 200, _fitting_out(fitting)

    payload = {"campaign_id": str(campaign_id), "fitting_id": str(fitting_id),
               **choice.model_dump(mode="json")}
    return await run_idempotent(request, member, "fittings.decide", payload, handler)
