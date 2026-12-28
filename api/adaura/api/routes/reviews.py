"""Reviews, recommendations and the selection (FR-048, FR-064, FR-069 to FR-077; D42, D44).

* ``GET /v1/campaigns/{id}/reviews``: the latest review of every version shown now, exactly
  one marked ``prioritized``. Reviews are made by AdAura without anyone asking: after a set is
  delivered, after every edit, and when a version is selected.
* ``POST /v1/campaigns/{id}/reviews``: ask again for a version whose review failed or was
  skipped. Free; at most 5 reviews per version.
* ``POST /v1/campaigns/{id}/reviews/{review_id}/recommendation``: accept (a paid action makes
  a new version, 202) or reject (nothing changes, 200).
* ``GET`` and ``PUT /v1/campaigns/{id}/selection``: the one visual and one text the campaign
  will run, and the page the ad opens. The answer carries ``revision`` and ``fingerprint``: send
  both with the G2 decision (``POST /v1/campaigns/{id}/decisions``, gate ``g2``), so an approval
  can only name what the member saw.

A review is advice: a score never approves or blocks anything. What blocks an approval is in
``blockers``. Any change to a selected item withdraws a standing approval; the answer says so
in ``approval_withdrawn``.

Reads are open to every member and work in any campaign state.
"""

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.review_store import ReviewEntry, ReviewStore
from adaura.adapters.reviews import StoredReview
from adaura.adapters.selections import SelectionState
from adaura.adapters.tenancy import Member
from adaura.api.actions import ActionOut, begin_action, studio_store
from adaura.api.approvals import ApprovalOut, approval_out, selection_refused, selection_store
from adaura.api.content import not_found, refused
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
from adaura.api.reviewed import ReviewOut, review_out
from adaura.domain.creative.generation import GenerationRefused, ItemKind
from adaura.domain.creative.review import prioritized
from adaura.domain.creative.selection import SelectionRefused, destination_link
from adaura.domain.creative.studio import Action
from adaura.domain.web_address import MAX_URL_LENGTH

router = APIRouter(prefix="/v1", tags=["reviews"])

CurrentMember = Annotated[Member, Depends(current_member)]
REVIEWS = "/campaigns/{campaign_id}/reviews"
SELECTION = "/campaigns/{campaign_id}/selection"


class ReviewEntryOut(BaseModel):
    review: ReviewOut
    item_id: UUID
    set_id: UUID
    kind: ItemKind
    slot: int
    version_number: int
    # Exactly one review of the list: the recommendation to show first (FR-075).
    prioritized: bool


class ReviewListOut(BaseModel):
    campaign_id: UUID
    reviews: list[ReviewEntryOut]
    # Shown versions still waiting for their first review.
    unreviewed: int


class ReviewRequest(BaseModel):
    # The version its item shows now.
    version_id: UUID


class ReviewQueuedOut(BaseModel):
    review_id: UUID
    # Follow it on the job list or the event stream.
    job_id: UUID


class RecommendationDecision(BaseModel):
    decision: Literal["accepted", "rejected"]
    # For an acceptance: from the quote of the recommendation's ``operation``. When sent, a
    # changed rate is refused, not charged.
    rate_version: Annotated[int | None, Field(ge=1)] = None


class RecommendationDecisionOut(BaseModel):
    review_id: UUID
    decision: Literal["accepted", "rejected"]
    # Accepted: the action that makes the new version. Null for a rejection.
    action: ActionOut | None


class SideOut(BaseModel):
    """One side of the selection. Read the review in full from the review list."""

    item_id: UUID | None
    version_id: UUID | None
    review_id: UUID | None
    # pending, reviewed, review_failed or skipped; null when the version has no review yet.
    review_status: str | None
    score: int | None


class SelectionOut(BaseModel):
    campaign_id: UUID
    # Null until something is selected.
    id: UUID | None
    # Send it back as ``expected_revision``, and as ``target_version`` of a G2 decision.
    revision: int
    visual: SideOut
    copy_text: SideOut
    # The page the ad's button opens (FR-055); null until a member has named one.
    destination_url: str | None
    stage: str
    # What an approval would name now; null while a side or its review is missing.
    fingerprint: str | None
    # What still stops an approval: no_visual, no_copy, visual_review_pending…
    blockers: list[str]
    ready_for_approval: bool
    approved: bool
    # Of the two selected versions' reviews, the one whose recommendation comes first.
    prioritized_review_id: UUID | None
    # Every G2 decision of the campaign, newest first.
    decisions: list[ApprovalOut]


class SelectionChangedOut(SelectionOut):
    # The change withdrew a standing approval: the content must be approved again.
    approval_withdrawn: bool


class SelectionRequest(BaseModel):
    """What is left out keeps what it has."""

    visual_version_id: UUID | None = None
    copy_version_id: UUID | None = None
    # A public http or https page. It is part of what a G2 decision approves.
    destination_url: Annotated[str | None, Field(max_length=MAX_URL_LENGTH)] = None
    # The ``revision`` of the selection as loaded; 0 when nothing was selected yet.
    expected_revision: Annotated[int, Field(ge=0)]


def _reviews(request: Request) -> ReviewStore:
    store: ReviewStore | None = getattr(request.app.state, "reviews", None)
    if store is None:
        raise ApiError(503, "generation_unavailable", "Reviews are not available right now.")
    return store


def _entry_out(entry: ReviewEntry) -> ReviewEntryOut:
    return ReviewEntryOut(
        review=review_out(entry.review, entry.decision), item_id=entry.item_id,
        set_id=entry.set_id, kind=entry.kind, slot=entry.slot,
        version_number=entry.version_number, prioritized=entry.prioritized)


def _side(item_id: UUID | None, version_id: UUID | None,
          review: StoredReview | None) -> SideOut:
    return SideOut(item_id=item_id, version_id=version_id,
                   review_id=review.id if review else None,
                   review_status=review.status if review else None,
                   score=review.score if review else None)


def _selection(state: SelectionState) -> dict[str, Any]:
    choice = state.choice
    scored = [(review.id, kind, 0, review.score)
              for kind, review in ((ItemKind.VISUAL, state.visual_review),
                                   (ItemKind.COPY, state.copy_review))
              if review is not None and review.score is not None]
    return {
        "campaign_id": state.campaign_id, "id": state.selection_id,
        "revision": choice.revision,
        "visual": _side(choice.visual_item_id, choice.visual_version_id, state.visual_review),
        "copy_text": _side(choice.copy_item_id, choice.copy_version_id, state.copy_review),
        "destination_url": choice.destination_url,
        "stage": state.stage, "fingerprint": state.fingerprint,
        "blockers": list(state.blockers), "ready_for_approval": state.ready_for_approval,
        "approved": state.approved, "prioritized_review_id": prioritized(scored),
        "decisions": [approval_out(decision) for decision in state.decisions]}


@router.get(REVIEWS, response_model=ReviewListOut, dependencies=READS)
async def list_reviews(request: Request, campaign_id: UUID,
                       member: CurrentMember) -> ReviewListOut:
    """The latest review of every version the campaign shows now (FR-073 to FR-075)."""
    found = await _reviews(request).shown(member, campaign_id)
    if found is None:
        raise not_found()
    return ReviewListOut(campaign_id=campaign_id, unreviewed=found.unreviewed,
                         reviews=[_entry_out(entry) for entry in found.entries])


@router.post(REVIEWS, response_model=ReviewQueuedOut, status_code=202,
             dependencies=FREE_EDITS + EDITORS)
async def review_again(request: Request, campaign_id: UUID, wanted: ReviewRequest,
                       member: WritableMember) -> JSONResponse:
    """Ask for a new review of a shown version whose last one failed or was skipped. Free.
    409 while one is under way, when one is in force, or after 5 reviews of that version."""
    store = _reviews(request)

    async def handler() -> tuple[int, ReviewQueuedOut]:
        try:
            queued = await store.again(member, campaign_id, wanted.version_id)
        except GenerationRefused as refusal:
            raise refused(refusal) from refusal
        return 202, ReviewQueuedOut(review_id=queued.review_id, job_id=queued.job_id)

    payload = {"campaign_id": str(campaign_id), "version_id": str(wanted.version_id)}
    return await run_idempotent(request, member, "reviews.again", payload, handler)


@router.post(f"{REVIEWS}/{{review_id}}/recommendation",
             response_model=RecommendationDecisionOut, status_code=202,
             responses={200: {"model": RecommendationDecisionOut}},
             dependencies=GENERATIONS + EDITORS)
async def decide_recommendation(request: Request, campaign_id: UUID, review_id: UUID,
                                wanted: RecommendationDecision,
                                member: WritableMember) -> JSONResponse:
    """Accept or reject a review's recommendation (FR-076). Accepting starts the paid action
    the recommendation names, on the words the review stored, and answers 202; 0 is charged
    when nothing usable comes back, and the recommendation is then open again. Rejecting
    stores the decision and answers 200; the content is not touched."""

    async def handler() -> tuple[int, RecommendationDecisionOut]:
        if wanted.decision == "accepted":
            store = studio_store(request)
            action = await begin_action(
                request, Action.RECOMMENDATION, wanted.rate_version,
                lambda gate: store.accept(member, campaign_id, review_id, gate))
            return 202, RecommendationDecisionOut(review_id=review_id, decision="accepted",
                                                  action=action)
        try:
            await _reviews(request).reject(member, campaign_id, review_id)
        except GenerationRefused as refusal:
            raise refused(refusal) from refusal
        return 200, RecommendationDecisionOut(review_id=review_id, decision="rejected",
                                              action=None)

    payload = {"campaign_id": str(campaign_id), "review_id": str(review_id),
               **wanted.model_dump()}
    return await run_idempotent(request, member, "reviews.recommendation", payload, handler)


@router.get(SELECTION, response_model=SelectionOut, dependencies=READS)
async def get_selection(request: Request, campaign_id: UUID,
                        member: CurrentMember) -> SelectionOut:
    """The selected visual and text, with what an approval would name and what still blocks
    one (FR-048, FR-064, FR-093)."""
    state = await selection_store(request).get(member, campaign_id)
    if state is None:
        raise selection_refused(SelectionRefused("not_found"))
    return SelectionOut(**_selection(state))


@router.put(SELECTION, response_model=SelectionChangedOut, dependencies=FREE_EDITS + EDITORS)
async def put_selection(request: Request, campaign_id: UUID, wanted: SelectionRequest,
                        member: WritableMember) -> JSONResponse:
    """Select a visual, a text and the page the ad opens, together or one by one. A visual or
    a text is the version its item shows now, from a set made from the campaign as it stands;
    one without a review gets it. Selecting what is already selected changes nothing and
    leaves an approval standing; any other change withdraws it."""
    if (wanted.visual_version_id, wanted.copy_version_id,
            wanted.destination_url) == (None, None, None):
        raise refused(GenerationRefused(
            "invalid_request", ("visual_version_id", "copy_version_id", "destination_url")))
    store = selection_store(request)

    async def handler() -> tuple[int, SelectionChangedOut]:
        try:
            link = (None if wanted.destination_url is None
                    else destination_link(wanted.destination_url))
            selected = await store.put(member, campaign_id, wanted.visual_version_id,
                                       wanted.copy_version_id, wanted.expected_revision, link)
        except SelectionRefused as refusal:
            raise selection_refused(refusal) from refusal
        return 200, SelectionChangedOut(**_selection(selected.state),
                                        approval_withdrawn=selected.approval_withdrawn)

    payload = {"campaign_id": str(campaign_id), **wanted.model_dump(mode="json")}
    return await run_idempotent(request, member, "selection.put", payload, handler)
