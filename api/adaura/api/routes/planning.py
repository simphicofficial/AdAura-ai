"""Campaign plans and the G1 decision (FR-025–031, D29–D31).

- ``POST /v1/campaigns/{campaign_id}/plans``: an Owner or Editor asks for a plan draft (202).
  Optional hints: an occasion, a start date, a budget, notes. One credit is held and charged
  only when a plan is stored. Send ``Idempotency-Key``.
- ``GET /v1/campaigns/{campaign_id}/plans``: the plan versions, newest first, and the
  decisions taken on them.
- ``GET /v1/campaigns/{campaign_id}/plans/{version}``: one version in full.
- ``PATCH /v1/campaigns/{campaign_id}/plans/{version}``: edit the latest version. The result
  is a new version that must be approved on its own.
- ``POST /v1/campaigns/{campaign_id}/decisions``: approve or reject the exact plan version and
  fingerprint that was reviewed (G1). A rejection asks for a new draft. Send
  ``Idempotency-Key``.

A campaign of another business answers 404, the same as an unknown one.
"""

from datetime import date as Day
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.planning import Approval, PlanRefused, PlanStore, PlanVersion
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
from adaura.api.errors import BILLING_ERRORS, ApiError
from adaura.domain.billing.credits import BillingError
from adaura.domain.planning.plans import MAX_BUDGET_MINOR, MAX_HASHTAGS, MAX_PHASES, PlanRequest

router = APIRouter(prefix="/v1", tags=["planning"])

CurrentMember = Annotated[Member, Depends(current_member)]
VersionNumber = Annotated[int, Path(ge=1, le=100_000)]
Currency = Literal["PKR", "INR", "BDT", "USD"]
BudgetKind = Literal["daily", "lifetime"]


class PlanStart(BaseModel):
    """Every field is optional guidance for the draft."""

    occasion_id: UUID | None = None
    occurrence: str | None = Field(default=None, max_length=40, pattern=r"^[0-9A-Za-z\-]+$")
    starts_on: Day | None = None
    budget_minor: int | None = Field(default=None, ge=1, le=MAX_BUDGET_MINOR)
    budget_kind: BudgetKind | None = None
    currency: Currency | None = None
    notes: str | None = Field(default=None, max_length=1000)


class BudgetBody(BaseModel):
    amount_minor: int = Field(ge=1, le=MAX_BUDGET_MINOR)
    currency: Currency
    kind: BudgetKind


class PhaseBody(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    starts_on: Day
    ends_on: Day
    ads_per_week: int = Field(ge=1, le=14)
    allocation_minor: int = Field(ge=1, le=MAX_BUDGET_MINOR)
    focus: str = Field(default="", max_length=300)


class PlanEdit(BaseModel):
    """Only the fields sent change. Objective, occasion and placement come from the campaign."""

    audience: str | None = Field(default=None, max_length=500)
    key_message: str | None = Field(default=None, max_length=300)
    tone: str | None = Field(default=None, max_length=120)
    starts_on: Day | None = None
    ends_on: Day | None = None
    budget: BudgetBody | None = None
    phases: list[PhaseBody] | None = Field(default=None, min_length=1, max_length=MAX_PHASES)
    hashtags: list[str] | None = Field(default=None, max_length=MAX_HASHTAGS)


class DecisionBody(BaseModel):
    gate: Literal["g1", "g2", "g3", "g4", "g5"]
    target_version: int = Field(ge=1)
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")
    decision: Literal["approved", "rejected"]
    feedback: str | None = Field(default=None, max_length=1000)


class OccasionOut(BaseModel):
    occasion_id: UUID
    custom: bool
    occurrence: str
    name: str
    date: Day


class BriefOut(BaseModel):
    objective: str
    audience: str
    key_message: str
    tone: str
    starts_on: Day
    ends_on: Day
    days: int
    budget: BudgetBody
    total_minor: int
    phases: list[PhaseBody]
    hashtags: list[str]
    occasion: OccasionOut | None
    rationale: str
    placement: str


class PlanSummary(BaseModel):
    id: UUID
    version: int
    source: str
    fingerprint: str
    model: str | None
    prompt_version: str | None
    created_by: UUID | None
    created_at: datetime


class PlanOut(PlanSummary):
    brief: BriefOut
    input_refs: dict[str, Any]


class ApprovalOut(BaseModel):
    id: UUID
    gate: str
    target_id: UUID
    target_version: int
    fingerprint: str
    decision: str
    feedback: str | None
    decided_by: UUID
    role_at_decision: str
    decided_at: datetime
    superseded_at: datetime | None
    standing: bool


class PlanList(BaseModel):
    versions: list[PlanSummary]
    decisions: list[ApprovalOut]


class PlanAccepted(BaseModel):
    job_id: UUID
    stage: str


class DecisionOut(BaseModel):
    approval: ApprovalOut
    job_id: UUID
    stage: str


_REFUSALS: dict[str, tuple[int, str]] = {
    "not_found": (404, "This campaign was not found."),
    "plan_in_progress": (409, "A plan is already being drafted for this campaign."),
    "not_plannable": (409, "This campaign's stage does not allow a new plan."),
    "unknown_occasion": (422, "The chosen occasion was not found."),
    "not_reviewable": (409, "The plan can be changed only while it waits for review."),
    "stale_version": (409, "The plan changed since you loaded it. Reload and review it again."),
    "forbidden": (403, "Your role does not allow this decision."),
    "invalid_plan": (422, "The plan breaks one or more rules."),
    "gate_unavailable": (409, "This approval step is not available yet."),
}


def _store(request: Request) -> PlanStore:
    store: PlanStore | None = getattr(request.app.state, "plans", None)
    if store is None:
        raise ApiError(503, "planning_unavailable", "Planning is not available right now.")
    return store


def _refused(refusal: PlanRefused, extra: dict[str, Any] | None = None) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    return ApiError(status, refusal.code, message, extra={**refusal.details, **(extra or {})})


def _billing(error: BillingError) -> ApiError:
    status, message = BILLING_ERRORS.get(type(error), (409, "Billing does not allow this."))
    return ApiError(status, error.code, message)


async def _current_version(store: PlanStore, member: Member, campaign_id: UUID) -> int | None:
    versions = await store.versions(member, campaign_id)
    return versions[0].version if versions else None


def _summary(plan: PlanVersion) -> PlanSummary:
    return PlanSummary(id=plan.id, version=plan.version, source=plan.source,
                       fingerprint=plan.fingerprint, model=plan.model,
                       prompt_version=plan.prompt_version, created_by=plan.created_by,
                       created_at=plan.created_at)


def _plan(plan: PlanVersion) -> PlanOut:
    b = plan.brief
    brief = BriefOut(
        objective=b.objective.value, audience=b.audience, key_message=b.key_message,
        tone=b.tone, starts_on=b.starts_on, ends_on=b.ends_on, days=b.days,
        budget=BudgetBody(amount_minor=b.budget.amount_minor,
                          currency=b.budget.currency,  # type: ignore[arg-type]
                          kind=b.budget.kind),
        total_minor=b.total_minor,
        phases=[PhaseBody(**vars(p)) for p in b.phases],
        hashtags=list(b.hashtags),
        occasion=OccasionOut(**vars(b.occasion)) if b.occasion else None,
        rationale=b.rationale, placement=b.placement,
    )
    return PlanOut(**_summary(plan).model_dump(), brief=brief, input_refs=plan.input_refs)


def _approval(a: Approval) -> ApprovalOut:
    return ApprovalOut(id=a.id, gate=a.gate, target_id=a.target_id,
                       target_version=a.target_version, fingerprint=a.fingerprint,
                       decision=a.decision, feedback=a.feedback, decided_by=a.decided_by,
                       role_at_decision=a.role_at_decision, decided_at=a.decided_at,
                       superseded_at=a.superseded_at, standing=a.standing)


@router.post("/campaigns/{campaign_id}/plans", status_code=202, response_model=PlanAccepted,
             dependencies=GENERATIONS + EDITORS)
async def start_plan(request: Request, campaign_id: UUID, hints: PlanStart,
                     member: WritableMember) -> JSONResponse:
    """Ask for a plan draft (FR-025–028). Holds one credit until the plan is stored."""
    store = _store(request)

    async def handler() -> tuple[int, object]:
        try:
            job_id = await store.start(member, campaign_id, PlanRequest(**hints.model_dump()))
        except PlanRefused as refusal:
            raise _refused(refusal) from refusal
        except BillingError as error:
            # A definite refusal is this key's answer, so it is stored and replayed.
            raise _billing(error) from error
        return 202, PlanAccepted(job_id=job_id, stage="planning")

    payload = {"campaign_id": str(campaign_id), **hints.model_dump(mode="json")}
    return await run_idempotent(request, member, "plans.start", payload, handler)


@router.get("/campaigns/{campaign_id}/plans", response_model=PlanList, dependencies=READS)
async def list_plans(request: Request, campaign_id: UUID, member: CurrentMember) -> PlanList:
    """Plan versions, newest first, and the decisions taken on them (FR-029–031)."""
    store = _store(request)
    versions = await store.versions(member, campaign_id)
    if versions is None:
        raise _refused(PlanRefused("not_found"))
    approvals = await store.approvals(member, campaign_id)
    return PlanList(versions=[_summary(v) for v in versions],
                    decisions=[_approval(a) for a in approvals])


@router.get("/campaigns/{campaign_id}/plans/{version}", response_model=PlanOut,
            dependencies=READS)
async def get_plan(request: Request, campaign_id: UUID, version: VersionNumber,
                   member: CurrentMember) -> PlanOut:
    """One plan version with its fingerprint, which a G1 decision must quote."""
    found = await _store(request).version(member, campaign_id, version)
    if found is None:
        raise ApiError(404, "not_found", "This plan was not found.")
    return _plan(found)


@router.patch("/campaigns/{campaign_id}/plans/{version}", response_model=PlanOut,
              dependencies=WRITES + EDITORS)
async def edit_plan(request: Request, campaign_id: UUID, version: VersionNumber,
                    change: PlanEdit, member: WritableMember) -> PlanOut:
    """Edit the latest plan (FR-029). ``version`` must be the latest version."""
    store = _store(request)
    changes = change.model_dump(mode="json", exclude_unset=True)
    try:
        edited = await store.edit(member, campaign_id, version, changes)
    except PlanRefused as refusal:
        extra: dict[str, Any] = {}
        if refusal.code == "stale_version" and "current_version" not in refusal.details:
            extra["current_version"] = await _current_version(store, member, campaign_id)
        raise _refused(refusal, extra) from refusal
    return _plan(edited)


@router.post("/campaigns/{campaign_id}/decisions", status_code=202, response_model=DecisionOut,
             dependencies=DECISIONS + APPROVERS)
async def record_decision(request: Request, campaign_id: UUID, body: DecisionBody,
                          member: WritableMember) -> JSONResponse:
    """Approve or reject the exact plan version reviewed (G1, FR-030, FR-031)."""
    store = _store(request)

    async def handler() -> tuple[int, object]:
        try:
            result = await store.decide(member, campaign_id, body.gate, body.target_version,
                                        body.fingerprint, body.decision, body.feedback)
        except PlanRefused as refusal:
            extra: dict[str, Any] = {}
            if refusal.code == "stale_version":
                extra["current_version"] = await _current_version(store, member, campaign_id)
            raise _refused(refusal, extra) from refusal
        except BillingError as error:
            raise _billing(error) from error
        return 202, DecisionOut(approval=_approval(result.approval), job_id=result.job_id,
                                stage=result.stage)

    payload = {"campaign_id": str(campaign_id), **body.model_dump(mode="json")}
    return await run_idempotent(request, member, "plans.decide", payload, handler)
