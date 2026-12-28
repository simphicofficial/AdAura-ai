"""Campaign records (FR-020, FR-024, FR-030, FR-032, FR-092, FR-093, FR-095).

- ``POST /v1/campaigns``: Owner or Editor creates a draft from a complete brand. Send
  ``Idempotency-Key``; a repeat returns the same draft and takes one slot.
- ``GET /v1/campaigns``: the business's campaigns, newest change first, by page.
- ``GET /v1/campaigns/prefill``: fast-launch suggestions (FR-032). Nothing is saved.
- ``GET /v1/campaigns/{campaign_id}``: full detail with its brand snapshot and status history.
- ``PATCH /v1/campaigns/{campaign_id}``: edit the fields the status allows (FR-095), with
  ``expected_revision``.
- ``GET /v1/campaigns/{campaign_id}/deletion``: what deleting it would do, to show first.
- ``DELETE /v1/campaigns/{campaign_id}?expected_revision=``: Owner or Editor removes it for the
  whole business (D66). A repeat answers 404.

A campaign of another business answers 404, the same as an unknown one.
"""

from datetime import UTC, date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.brand import BrandStore
from adaura.adapters.campaigns import CampaignStore, StatusChange
from adaura.adapters.tenancy import Member
from adaura.api.brief_fields import Audience, BudgetKind, BudgetMinor, Currency, Days, StartDay
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import EDITORS, READS, WRITES, WritableMember, run_idempotent
from adaura.api.errors import BILLING_ERRORS, ApiError
from adaura.domain.billing.credits import BillingError
from adaura.domain.brand.profile import SetupState
from adaura.domain.campaigns.campaigns import (
    WISH_FIELDS,
    Campaign,
    CampaignInputs,
    CampaignRefused,
    Objective,
    PresentationMode,
    Source,
    check_can_create,
    decode_cursor,
    editable_fields,
    encode_cursor,
    normalize_inputs,
    plan_edit,
    prefill,
)
from adaura.domain.campaigns.guide import guide
from adaura.domain.campaigns.lifecycle import CampaignStatus
from adaura.domain.identity.roles import Capability, can

router = APIRouter(prefix="/v1", tags=["campaigns"])

CurrentMember = Annotated[Member, Depends(current_member)]

# Text must contain a visible character; surrounding spaces are trimmed before saving.
VISIBLE = r"\S"


class BriefWishes(BaseModel):
    """What the brief asks of the plan (FR-025, FR-079). A plan draft starts from it. A budget
    is an amount with its kind and currency; clearing the amount clears all three."""

    audience: Audience | None = None
    starts_on: StartDay | None = None
    days: Days | None = None
    budget_minor: BudgetMinor | None = None
    budget_kind: BudgetKind | None = None
    currency: Currency | None = None


class CampaignCreate(BriefWishes):
    name: str = Field(min_length=1, max_length=120, pattern=VISIBLE)
    objective: Objective
    product_name: str = Field(min_length=1, max_length=120, pattern=VISIBLE)
    product_description: str | None = Field(default=None, max_length=2000)
    presentation_mode: PresentationMode


class CampaignEdit(BriefWishes):
    """Only the fields sent are changed. A blank description or audience clears it."""

    name: str | None = Field(default=None, max_length=120)
    objective: Objective | None = None
    product_name: str | None = Field(default=None, max_length=120)
    product_description: str | None = Field(default=None, max_length=2000)
    presentation_mode: PresentationMode | None = None
    expected_revision: int = Field(ge=1)


class StatusChangeOut(BaseModel):
    from_status: CampaignStatus | None
    to_status: CampaignStatus
    changed_by: UUID | None
    changed_at: datetime


class PlannedOut(BaseModel):
    """Dates and total spend: the plan's once there is one, the brief's before that. What
    neither says is null."""

    starts_on: date | None
    ends_on: date | None
    total_minor: int | None
    currency: str | None
    source: Literal["plan", "brief"]


class CampaignSummary(BaseModel):
    id: UUID
    name: str
    objective: Objective
    product_name: str
    presentation_mode: PresentationMode
    status: CampaignStatus
    stage: str
    revision: int
    updated_at: datetime
    planned: PlannedOut | None
    # The selected picture, or the main product photo before one is selected. Read it with
    # ``GET /v1/assets/{asset_id}/view``.
    picture_asset_id: UUID | None


class GuideStageOut(BaseModel):
    key: str
    title: str
    explanation: str
    required_inputs: list[str]
    state: str


class GuideOut(BaseModel):
    """Guided mode (FR-031): every stage, what it needs and the next action."""

    stages: list[GuideStageOut]
    next_action: str


class CampaignDetail(CampaignSummary):
    product_description: str | None
    audience: str | None
    starts_on: date | None
    days: int | None
    budget_minor: int | None
    budget_kind: BudgetKind | None
    currency: Currency | None
    # When one of the six fields above last changed. A plan made later has newer values.
    wishes_saved_at: datetime | None
    brand_version_id: UUID
    brand_version: int
    created_by: UUID
    updated_by: UUID | None
    created_at: datetime
    editable_fields: list[str]
    can_edit: bool
    # The member's role allows deleting. Ask ``/deletion`` whether the campaign allows it now.
    can_delete: bool
    status_history: list[StatusChangeOut]
    guide: GuideOut


class CampaignPage(BaseModel):
    campaigns: list[CampaignSummary]
    next_cursor: str | None


class DeletionOut(BaseModel):
    """What deleting would do now. ``counts_until`` says how long the campaign would still count
    against the plan's limit; null means that its place is free at once."""

    blocked_by: Literal["campaign_live", "work_in_progress"] | None
    counts_until: datetime | None
    revision: int


class DeletedOut(BaseModel):
    counts_until: datetime | None


class PrefillOut(BaseModel):
    name: str | None
    objective: Objective | None
    product_name: str | None
    product_description: str | None
    presentation_mode: PresentationMode | None
    sources: dict[str, Source]
    based_on_campaign_id: UUID | None
    brand_complete: bool


_REFUSALS: dict[str, tuple[int, str]] = {
    "forbidden": (403, "Your role does not allow this."),
    "stale_revision": (409, "The campaign changed since you loaded it. Reload and try again."),
    "not_editable": (409, "This campaign's status does not allow changing these fields."),
    "brand_incomplete": (409, "Complete the brand profile before creating a campaign."),
    "invalid_cursor": (422, "The page cursor is not valid. Start from the first page."),
    "required": (422, "These fields cannot be empty."),
    "invalid_value": (422, "These fields have a value that is not allowed."),
    "plan_in_progress": (409, "A plan is being drafted. Change these fields when it is ready."),
    "generation_in_progress": (409, "Content is being generated for this campaign. "
                                     "Change this when it is ready."),
    "not_found": (404, "This campaign was not found."),
    "campaign_live": (409, "End this campaign before you delete it."),
    "work_in_progress": (409, "AdAura is still working on this campaign. "
                              "Try again when it is done."),
}


def _store(request: Request) -> CampaignStore:
    store: CampaignStore | None = getattr(request.app.state, "campaigns", None)
    if store is None:
        raise ApiError(503, "campaigns_unavailable", "Campaigns are not available right now.")
    return store


def _brand(request: Request) -> BrandStore:
    store: BrandStore | None = getattr(request.app.state, "brand", None)
    if store is None:
        raise ApiError(503, "campaigns_unavailable", "Campaigns are not available right now.")
    return store


def _refused(refusal: CampaignRefused, extra: dict[str, object] | None = None) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    details: dict[str, object] = dict(extra or {})
    if refusal.code == "not_editable" and refusal.status is not None:
        details["status"] = refusal.status.value
        details["field_errors"] = {
            name: f"Cannot be changed while the campaign is {refusal.status.value}."
            for name in refusal.fields
        }
    if refusal.code == "required":
        details["field_errors"] = {name: "This field is required." for name in refusal.fields}
    if refusal.code == "invalid_value":
        details["field_errors"] = {name: "This value is not allowed." for name in refusal.fields}
    return ApiError(status, refusal.code, message, extra=details)


def _billing(error: BillingError) -> ApiError:
    status, message = BILLING_ERRORS.get(type(error), (409, "Billing does not allow this."))
    return ApiError(status, error.code, message)


def _summary(c: Campaign) -> CampaignSummary:
    return CampaignSummary(
        id=c.id, name=c.inputs.name, objective=c.inputs.objective,
        product_name=c.inputs.product_name, presentation_mode=c.inputs.presentation_mode,
        status=c.status, stage=c.stage, revision=c.revision, updated_at=c.updated_at,
        planned=PlannedOut(**vars(c.planned)) if c.planned else None,
        picture_asset_id=c.picture_asset_id,
    )


def _detail(c: Campaign, member: Member, history: list[StatusChange]) -> CampaignDetail:
    may_edit = can(member.role, Capability.EDIT_BRAND_AND_DRAFTS)
    fields = sorted(editable_fields(c.status)) if may_edit else []
    return CampaignDetail(
        **_summary(c).model_dump(),
        product_description=c.inputs.product_description,
        **{name: getattr(c.inputs, name) for name in WISH_FIELDS},
        wishes_saved_at=c.wishes_saved_at,
        brand_version_id=c.brand_version_id,
        brand_version=c.brand_version,
        created_by=c.created_by,
        updated_by=c.updated_by,
        created_at=c.created_at,
        editable_fields=fields,
        can_edit=bool(fields),
        can_delete=may_edit,
        status_history=[StatusChangeOut(**vars(h)) for h in history],
        guide=_guide(c),
    )


def _guide(c: Campaign) -> GuideOut:
    found = guide(c.stage, c.inputs.presentation_mode.value)
    return GuideOut(
        stages=[GuideStageOut(key=s.key, title=s.title, explanation=s.explanation,
                              required_inputs=list(s.required_inputs), state=s.state)
                for s in found.stages],
        next_action=found.next_action,
    )


def _not_found() -> ApiError:
    return _refused(CampaignRefused("not_found"))


@router.post("/campaigns", status_code=201, response_model=CampaignDetail,
             dependencies=WRITES + EDITORS)
async def create_campaign(
    request: Request, draft: CampaignCreate, member: WritableMember
) -> JSONResponse:
    """Create a draft from the complete brand (FR-024). Send ``Idempotency-Key``."""
    store = _store(request)

    async def handler() -> tuple[int, object]:
        try:
            check_can_create(member.role, brand_complete=True)
            inputs = normalize_inputs(CampaignInputs(**draft.model_dump()))
            created = await store.create(member, inputs)
        except CampaignRefused as refusal:
            raise _refused(refusal) from refusal
        except BillingError as error:
            # A definite refusal is this key's answer, so it is stored and replayed.
            raise _billing(error) from error
        return 201, _detail(created, member, await store.history(member, created.id))

    return await run_idempotent(request, member, "campaigns.create", draft, handler)


@router.get("/campaigns", response_model=CampaignPage, dependencies=READS)
async def list_campaigns(
    request: Request,
    member: CurrentMember,
    status: CampaignStatus | None = None,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> CampaignPage:
    """The business's campaigns, newest change first (FR-092)."""
    try:
        after = decode_cursor(cursor) if cursor else None
    except CampaignRefused as refusal:
        raise _refused(refusal) from refusal
    page = await _store(request).list(member, status, after, limit)
    return CampaignPage(
        campaigns=[_summary(c) for c in page.campaigns],
        next_cursor=encode_cursor(page.next_cursor) if page.next_cursor else None,
    )


@router.get("/campaigns/prefill", response_model=PrefillOut, dependencies=READS + EDITORS)
async def get_campaign_prefill(request: Request, member: CurrentMember) -> PrefillOut:
    """Fast-launch suggestions from the brand and the latest campaign (FR-032)."""
    brand = await _brand(request).get(member)
    latest = await _store(request).latest(member)
    suggestion = prefill(brand.fields, latest, datetime.now(UTC))
    return PrefillOut(**vars(suggestion),
                      brand_complete=brand.setup_state is SetupState.COMPLETE)


@router.get("/campaigns/{campaign_id}", response_model=CampaignDetail, dependencies=READS)
async def get_campaign(request: Request, campaign_id: UUID,
                       member: CurrentMember) -> CampaignDetail:
    """Full campaign detail with its brand snapshot and status history (FR-093)."""
    store = _store(request)
    found = await store.get(member, campaign_id)
    if found is None:
        raise _not_found()
    return _detail(found, member, await store.history(member, campaign_id))


@router.patch("/campaigns/{campaign_id}", response_model=CampaignDetail,
              dependencies=WRITES + EDITORS)
async def update_campaign(
    request: Request, campaign_id: UUID, change: CampaignEdit, member: WritableMember
) -> CampaignDetail:
    """Edit the fields the campaign's status allows (FR-095)."""
    store = _store(request)
    current = await store.get(member, campaign_id)
    if current is None:
        raise _not_found()
    changes = change.model_dump(exclude_unset=True, exclude={"expected_revision"})
    try:
        plan = plan_edit(current, changes, change.expected_revision, member.role)
        if not plan.changed:
            return _detail(current, member, await store.history(member, campaign_id))
        updated = await store.update(member, campaign_id, plan, change.expected_revision)
    except CampaignRefused as refusal:
        extra: dict[str, object] = {}
        if refusal.code == "stale_revision":
            latest = await store.get(member, campaign_id)
            extra["current_revision"] = latest.revision if latest else None
        raise _refused(refusal, extra) from refusal
    return _detail(updated, member, await store.history(member, campaign_id))


@router.get("/campaigns/{campaign_id}/deletion", response_model=DeletionOut,
            dependencies=READS + EDITORS)
async def get_campaign_deletion(request: Request, campaign_id: UUID,
                                member: CurrentMember) -> DeletionOut:
    """What deleting the campaign would do now. Show it before asking for the decision."""
    found = await _store(request).deletion(member, campaign_id)
    if found is None:
        raise _not_found()
    return DeletionOut(**vars(found))


@router.delete("/campaigns/{campaign_id}", response_model=DeletedOut,
               dependencies=WRITES + EDITORS)
async def delete_campaign(
    request: Request, campaign_id: UUID, member: WritableMember,
    expected_revision: Annotated[int, Query(ge=1)],
) -> DeletedOut:
    """Delete the campaign for the whole business. Used credits are not returned (D66)."""
    try:
        counts_until = await _store(request).delete(member, campaign_id, expected_revision)
    except CampaignRefused as refusal:
        raise _refused(refusal) from refusal
    return DeletedOut(counts_until=counts_until)
