"""Generation sets: the visuals and copy made from an approved plan (FR-041, FR-043 to
FR-061; D34, D40).

A member reads the price of a set, asks for it, and reads what was delivered. A set that
missed some slots is still usable: retrying what is missing is optional and holds credits only
for the slots retried. A text overlay is drawn on a visual by a free background job.

Reads return asset IDs; ``GET /v1/assets/{id}/view`` issues the short-lived link.
"""

from datetime import datetime
from typing import Annotated, Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.generations import (
    GenerationSet,
    GenerationStore,
    SetDetail,
    SetSummary,
    Version,
)
from adaura.adapters.quotes import PaidRefused
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import (
    EDITORS,
    FREE_EDITS,
    GENERATIONS,
    READS,
    WritableMember,
    run_idempotent,
)
from adaura.api.errors import ApiError
from adaura.api.paid import SetQuoteOut, paid_refused, set_gate, set_quote_out
from adaura.domain.creative.format_rules import PROFILE
from adaura.domain.creative.generation import (
    MAX_VISUALS,
    MIN_VISUALS,
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    SetStatus,
    check_request,
    failure_message,
)
from adaura.domain.creative.overlays import COVERAGE_WARNING, coverage
from adaura.domain.identity.roles import Capability, can

router = APIRouter(prefix="/v1", tags=["generations"])

CurrentMember = Annotated[Member, Depends(current_member)]


class GenerationRequest(BaseModel):
    # 3 to 5; 4 when left out.
    target_visuals: int | None = None
    # Up to two tones for the copy. With none, the plan's tone is used.
    tones: Annotated[list[str] | None, Field(max_length=8)] = None
    # An optional background for the lifestyle visuals, in the member's words.
    scene: Annotated[str | None, Field(max_length=1000)] = None
    # From the quote. When sent, a changed rate is refused, not charged.
    quote_token: Annotated[str | None, Field(max_length=200)] = None
    expected_revision: Annotated[int, Field(ge=1)]


class RetryMissingRequest(BaseModel):
    quote_token: Annotated[str | None, Field(max_length=200)] = None
    expected_revision: Annotated[int, Field(ge=1)]


class OverlayRequest(BaseModel):
    # discount, limited_offer or cta.
    kind: Annotated[str, Field(max_length=30)]
    # For a discount without its own text: 1 to 90.
    percent: int | None = None
    # The member's own wording, up to 40 characters. It replaces the default.
    text: Annotated[str | None, Field(max_length=400)] = None
    # The number of the version the member is looking at.
    expected_version: Annotated[int, Field(ge=1)]


class CopyOut(BaseModel):
    primary_text: str
    headline: str
    description: str
    hashtags: list[str]
    cta: str
    language: str
    tone: str


class OverlayOut(BaseModel):
    kind: str
    text: str


class FormatCheckOut(BaseModel):
    profile: str
    # passed, repaired or blocked.
    outcome: str
    findings: list[dict[str, Any]]


class VersionOut(BaseModel):
    id: UUID
    number: int
    origin: str
    parent_version_id: UUID | None
    # A visual: read the picture through GET /v1/assets/{asset_id}/view.
    asset_id: UUID | None
    width: int | None
    height: int | None
    aspect: str | None
    copy_text: CopyOut | None
    overlays: list[OverlayOut]
    # Advice only: the overlays cover more than a fifth of the picture.
    overlay_coverage_high: bool
    model: str | None
    prompt_version: str | None
    format_check: FormatCheckOut | None
    created_at: datetime


class ItemOut(BaseModel):
    id: UUID
    kind: ItemKind
    slot: int
    treatment: str | None
    status: ItemStatus
    failure_code: str | None
    failure_message: str | None
    revision: int
    version: VersionOut | None


class SetOut(BaseModel):
    id: UUID
    campaign_id: UUID
    status: SetStatus
    target_visuals: int
    visuals_ready: int
    copy_ready: int
    tones: list[str]
    language: str
    scene: str | None
    # Made from the campaign's plan, images and fitting as they stand now.
    current: bool
    failure_code: str | None
    failure_message: str | None
    job_id: UUID
    revision: int
    created_at: datetime
    updated_at: datetime


class SetDetailOut(SetOut):
    items: list[ItemOut]
    missing_visual_slots: list[int]
    missing_copy: bool
    # The price of retrying what is missing, when a retry is possible.
    retry_quote: SetQuoteOut | None
    can_edit: bool


class SetsOut(BaseModel):
    campaign_id: UUID
    sets: list[SetOut]


class RequestGenerationOut(BaseModel):
    set: SetDetailOut
    job_id: UUID


class OverlayJobOut(BaseModel):
    job_id: UUID


_REFUSALS: dict[str, tuple[int, str]] = {
    "not_found": (404, "That item is not available."),
    "forbidden": (403, "Your role does not allow this."),
    "stale_revision": (409, "This changed since you loaded it. Reload and try again."),
    "invalid_request": (422, "Check the number of visuals, the tones and the scene."),
    "plan_not_approved": (409, "Approve the campaign plan before generating content."),
    "inputs_missing": (409, "Add product images and choose the main one first."),
    "fitting_required": (409, "Accept a fitting of the product on the model first."),
    "generation_in_progress": (409, "Content is already being generated for this campaign."),
    "content_locked": (409, "The campaign's content can no longer be changed."),
    "set_stale": (409, "The campaign changed after this was generated. Generate a new set."),
    "nothing_missing": (409, "Everything in this set was delivered."),
    "not_a_visual": (422, "An overlay can only be added to a visual."),
    "item_not_ready": (409, "This visual has no picture to draw on."),
    "stale_version": (409, "The visual changed since you loaded it. Reload and try again."),
    "invalid_overlay": (422, "Check the overlay's kind, percentage and text."),
}


def _store(request: Request) -> GenerationStore:
    store: GenerationStore | None = getattr(request.app.state, "generations", None)
    if store is None:
        raise ApiError(503, "generation_unavailable", "Generation is not available right now.")
    return store


def _refused(refusal: GenerationRefused) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    extra: dict[str, Any] = {"fields": list(refusal.fields)} if refusal.fields else {}
    return ApiError(status, refusal.code, message, extra=extra)


def _raced(error: psycopg.errors.Error) -> ApiError | None:
    """The database's own rules, reached only by a race the campaign lock should prevent."""
    if error.sqlstate == "AD006":
        return _refused(GenerationRefused("plan_not_approved"))
    if error.sqlstate == "AD007":
        return _refused(GenerationRefused("forbidden"))
    if error.sqlstate == "23505":
        return _refused(GenerationRefused("generation_in_progress"))
    if error.sqlstate in ("23514", "23503"):
        return _refused(GenerationRefused("fitting_required"))
    return None


def _version_out(version: Version) -> VersionOut:
    high = (version.width is not None and version.height is not None
            and coverage(version.overlays, version.width, version.height) > COVERAGE_WARNING)
    check = (FormatCheckOut(profile=PROFILE, outcome=version.check_outcome,
                            findings=list(version.check_findings))
             if version.check_outcome else None)
    return VersionOut(
        id=version.id, number=version.number, origin=version.origin,
        parent_version_id=version.parent_version_id, asset_id=version.asset_id,
        width=version.width, height=version.height, aspect=version.aspect,
        copy_text=CopyOut(**version.copy) if version.copy is not None else None,
        overlays=[OverlayOut(kind=o.kind.value, text=o.text) for o in version.overlays],
        overlay_coverage_high=high, model=version.model,
        prompt_version=version.prompt_version, format_check=check,
        created_at=version.created_at)


def _item_out(item: Item, versions: dict[UUID, Version]) -> ItemOut:
    shown = versions.get(item.current_version_id) if item.current_version_id else None
    return ItemOut(
        id=item.id, kind=item.kind, slot=item.slot,
        treatment=item.treatment.value if item.treatment else None, status=item.status,
        failure_code=item.failure_code, failure_message=failure_message(item.failure_code),
        revision=item.revision, version=_version_out(shown) if shown else None)


def _set_fields(found: GenerationSet, visuals: int, copy: int, current: bool) -> dict[str, Any]:
    return {
        "id": found.id, "campaign_id": found.campaign_id, "status": found.status,
        "target_visuals": found.target_visuals, "visuals_ready": visuals, "copy_ready": copy,
        "tones": list(found.tones), "language": found.language, "scene": found.scene,
        "current": current, "failure_code": found.failure_code,
        "failure_message": failure_message(found.failure_code), "job_id": found.job_id,
        "revision": found.revision, "created_at": found.created_at,
        "updated_at": found.updated_at,
    }


def _summary_out(summary: SetSummary) -> SetOut:
    return SetOut(**_set_fields(summary.set, summary.visuals_ready, summary.copy_ready,
                                summary.current))


def _detail_out(detail: SetDetail, member: Member) -> SetDetailOut:
    return SetDetailOut(
        **_set_fields(detail.set, detail.visuals_ready, detail.copy_ready, detail.current),
        items=[_item_out(item, detail.versions) for item in detail.items],
        missing_visual_slots=[item.slot for item in detail.missing.visuals],
        missing_copy=bool(detail.missing.copy),
        retry_quote=set_quote_out(detail.retry_quote) if detail.retry_quote else None,
        can_edit=(detail.editable and detail.current
                  and can(member.role, Capability.EDIT_BRAND_AND_DRAFTS)),
    )


@router.get("/campaigns/{campaign_id}/generations/quote", response_model=SetQuoteOut,
            dependencies=READS)
async def quote_generation(
    request: Request, campaign_id: UUID, member: CurrentMember,
    target_visuals: Annotated[int, Query(ge=MIN_VISUALS, le=MAX_VISUALS)] = 4,
) -> SetQuoteOut:
    """What a set of this size costs now, whether the balance covers it and, if not, the
    largest set it does cover. Holds nothing."""
    quote = await _store(request).quote(member, campaign_id, target_visuals)
    if quote is None:
        raise _refused(GenerationRefused("not_found"))
    return set_quote_out(quote)


@router.post("/campaigns/{campaign_id}/generations", response_model=RequestGenerationOut,
             status_code=202, dependencies=GENERATIONS + EDITORS)
async def request_generation(request: Request, campaign_id: UUID, wanted: GenerationRequest,
                             member: WritableMember) -> JSONResponse:
    """Generate a set of visuals and copy from the approved plan. Credits are held for every
    visual before any work starts; each is charged only when it is delivered."""
    store = _store(request)

    async def handler() -> tuple[int, RequestGenerationOut]:
        try:
            checked = check_request(wanted.target_visuals, wanted.tones, wanted.scene)
            detail, job_id = await store.request(
                member, campaign_id, checked, wanted.expected_revision,
                set_gate(request, wanted.quote_token))
        except GenerationRefused as refusal:
            raise _refused(refusal) from refusal
        except PaidRefused as refusal:
            raise paid_refused(refusal) from refusal
        except psycopg.errors.Error as error:
            raced = _raced(error)
            if raced is None:
                raise
            raise raced from error
        return 202, RequestGenerationOut(set=_detail_out(detail, member), job_id=job_id)

    payload = {"campaign_id": str(campaign_id), **wanted.model_dump()}
    return await run_idempotent(request, member, "generations.request", payload, handler)


@router.get("/campaigns/{campaign_id}/generations", response_model=SetsOut,
            dependencies=READS)
async def list_generations(request: Request, campaign_id: UUID,
                           member: CurrentMember) -> SetsOut:
    """The campaign's sets, newest first, with how much of each was delivered."""
    sets = await _store(request).recent(member, campaign_id)
    if sets is None:
        raise _refused(GenerationRefused("not_found"))
    return SetsOut(campaign_id=campaign_id, sets=[_summary_out(s) for s in sets])


@router.get("/campaigns/{campaign_id}/generations/{set_id}", response_model=SetDetailOut,
            dependencies=READS)
async def get_generation(request: Request, campaign_id: UUID, set_id: UUID,
                         member: CurrentMember) -> SetDetailOut:
    """One set: every slot with its status, the reason when it failed, and the version it
    shows with its Facebook Feed format check."""
    detail = await _store(request).get(member, campaign_id, set_id)
    if detail is None:
        raise _refused(GenerationRefused("not_found"))
    return _detail_out(detail, member)


@router.post("/campaigns/{campaign_id}/generations/{set_id}/retry-missing",
             response_model=RequestGenerationOut, status_code=202,
             dependencies=GENERATIONS + EDITORS)
async def retry_missing_generation(request: Request, campaign_id: UUID, set_id: UUID,
                                   wanted: RetryMissingRequest,
                                   member: WritableMember) -> JSONResponse:
    """Generate only what a set is missing. Credits are held for the retried slots alone, so
    a recovered set costs what a first-time success would have."""
    store = _store(request)

    async def handler() -> tuple[int, RequestGenerationOut]:
        try:
            detail, job_id = await store.retry_missing(
                member, campaign_id, set_id, wanted.expected_revision,
                set_gate(request, wanted.quote_token))
        except GenerationRefused as refusal:
            raise _refused(refusal) from refusal
        except PaidRefused as refusal:
            raise paid_refused(refusal) from refusal
        except psycopg.errors.Error as error:
            raced = _raced(error)
            if raced is None:
                raise
            raise raced from error
        return 202, RequestGenerationOut(set=_detail_out(detail, member), job_id=job_id)

    payload = {"campaign_id": str(campaign_id), "set_id": str(set_id), **wanted.model_dump()}
    return await run_idempotent(request, member, "generations.retry_missing", payload, handler)


@router.post("/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/overlays",
             response_model=OverlayJobOut, status_code=202,
             dependencies=FREE_EDITS + EDITORS)
async def add_generation_overlay(request: Request, campaign_id: UUID, set_id: UUID,
                                 item_id: UUID, wanted: OverlayRequest,
                                 member: WritableMember) -> JSONResponse:
    """Draw a discount, limited-offer or call-to-action overlay on a visual. Free. The result
    is a new version of that visual; the earlier one stays readable."""
    store = _store(request)

    async def handler() -> tuple[int, OverlayJobOut]:
        try:
            job_id = await store.add_overlay(
                member, campaign_id, set_id, item_id, wanted.kind, wanted.percent,
                wanted.text, wanted.expected_version)
        except GenerationRefused as refusal:
            raise _refused(refusal) from refusal
        return 202, OverlayJobOut(job_id=job_id)

    payload = {"campaign_id": str(campaign_id), "set_id": str(set_id),
               "item_id": str(item_id), **wanted.model_dump()}
    return await run_idempotent(request, member, "generations.overlay", payload, handler)
