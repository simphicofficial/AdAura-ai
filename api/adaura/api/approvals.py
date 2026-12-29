"""How an approval reads, and the G2 decision (FR-077, FR-122; D42).

Every gate stores the same approval row, so its output model lives here once. G1 is decided
through the plan store (``routes/planning.py``); G2 through the selection store, here.

G2 is a database gate. Nothing waits for it and no job starts from it, so its answer carries
``job_id: null``. An approval names the selection by its ``revision`` and ``fingerprint``; a
selection that changed since the member loaded it answers 409 ``stale_approval`` with the
current values, never an approval of content the member did not see.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel

from adaura.adapters.planning import Approval, Decision
from adaura.adapters.selections import SelectionStore
from adaura.adapters.tenancy import Member
from adaura.api.errors import ApiError
from adaura.domain.creative.selection import SelectionRefusal, SelectionRefused


class ApprovalOut(BaseModel):
    id: UUID
    # g1: the plan. g2: the selected content.
    gate: str
    # g1: the plan version's ID. g2: the selection's ID.
    target_id: UUID
    # g1: the plan version's number. g2: the selection's revision.
    target_version: int
    fingerprint: str
    decision: str
    feedback: str | None
    decided_by: UUID
    role_at_decision: str
    decided_at: datetime
    superseded_at: datetime | None
    # Approved and not withdrawn since.
    standing: bool


class DecisionOut(BaseModel):
    approval: ApprovalOut
    # The job a G1 decision started. Null for G2: nothing runs after it.
    job_id: UUID | None
    stage: str


def approval_out(a: Approval) -> ApprovalOut:
    return ApprovalOut(id=a.id, gate=a.gate, target_id=a.target_id,
                       target_version=a.target_version, fingerprint=a.fingerprint,
                       decision=a.decision, feedback=a.feedback, decided_by=a.decided_by,
                       role_at_decision=a.role_at_decision, decided_at=a.decided_at,
                       superseded_at=a.superseded_at, standing=a.standing)


# 404 for anything of another business or campaign, 403 for the role, 409 for a request that
# is fine but cannot be done to the selection as it stands now.
SELECTION_REFUSALS: dict[SelectionRefusal, tuple[int, str]] = {
    "not_found": (404, "That campaign or version is not available."),
    "forbidden": (403, "Your role does not allow this."),
    "content_locked": (409, "The campaign's content can no longer be changed."),
    "generation_in_progress": (409, "Content is being generated. Try again when it is done."),
    "stale_revision": (409, "The selection changed since you loaded it. Reload and try again."),
    "selection_invalid": (409, "This selection cannot be used as it stands. See the reasons."),
    "stale_approval": (409, "The content changed since you loaded it. Review it again."),
    "not_in_review": (409, "This campaign is not waiting for a content decision."),
    "already_approved": (409, "This content is already approved."),
    "plan_not_approved": (409, "Approve the campaign plan first."),
    "gate_unavailable": (409, "This approval step is not available yet."),
    "invalid_link": (422, "Check the website link and try again."),
}
LINK_HELP = "Enter the full address of a page on your website, such as https://yourstore.com/product."


def selection_refused(refusal: SelectionRefused) -> ApiError:
    """``reasons`` name what is wrong with a choice (``wrong_kind``, ``not_shown``…) or what
    still blocks an approval (``no_copy``, ``review_pending``…). ``current_revision`` and
    ``current_fingerprint`` are what a reload would show."""
    status, message = SELECTION_REFUSALS[refusal.code]
    extra: dict[str, Any] = {}
    if refusal.reasons:
        extra["reasons"] = list(refusal.reasons)
    if refusal.code == "invalid_link":
        extra["field_errors"] = {"destination_url": LINK_HELP}
    if refusal.revision is not None:
        extra["current_revision"] = refusal.revision
    if refusal.fingerprint is not None:
        extra["current_fingerprint"] = refusal.fingerprint
    return ApiError(status, refusal.code, message, extra=extra)


def selection_store(request: Request) -> SelectionStore:
    store: SelectionStore | None = getattr(request.app.state, "selections", None)
    if store is None:
        raise ApiError(503, "generation_unavailable", "Content is not available right now.")
    return store


async def decide_content(request: Request, member: Member, campaign_id: UUID,
                         target_version: int, fingerprint: str, decision: Decision,
                         feedback: str | None) -> DecisionOut:
    """Approve or reject the selected content (G2). Only a person's request reaches this: no
    worker, sweep or score calls it."""
    try:
        decided = await selection_store(request).decide(
            member, campaign_id, target_version, fingerprint, decision, feedback)
    except SelectionRefused as refusal:
        raise selection_refused(refusal) from refusal
    return DecisionOut(approval=approval_out(decided.approval), job_id=None,
                       stage=decided.stage)
