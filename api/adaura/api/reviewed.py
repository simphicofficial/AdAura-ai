"""How a review reads, wherever one is shown: the review list, the selection and a set's
items (FR-070 to FR-075; D44).

A review is advice. Its score never approves anything, and its policy flags are AdAura's own
pre-check, always shown with ``policy_label`` so nobody reads them as Meta's decision.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel

from adaura.adapters.reviews import StoredReview
from adaura.domain.creative.review import (
    POLICY_LABEL,
)
from adaura.domain.creative.review_queue import (
    REVIEW_MESSAGES,
    review_failure,
)
from adaura.domain.creative.studio import RECOMMENDED, WORKS


class RecommendationOut(BaseModel):
    """The one improvement a review recommends (FR-075)."""

    # instruct (change the picture as written), regenerate (a new picture) or rewrite (a new
    # text).
    kind: str
    text: str
    # The rate accepting it is priced by: ask ``GET /v1/billing/quote`` for this operation.
    operation: str
    # accepted or rejected once a member decided; null while it is open. An acceptance whose
    # action failed is open again.
    decision: str | None


class ReviewOut(BaseModel):
    id: UUID
    # The exact version that was judged.
    version_id: UUID
    # 1 for the first review of that version; at most 5.
    number: int
    # pending, reviewed, review_failed or skipped (the version was replaced before its turn).
    status: str
    # The judgement was carried over from the picture or text this version was made from (a
    # crop, an overlay or a restore); AdAura's own checks were run again on this version.
    reused: bool
    # 1 to 10, only when reviewed.
    score: int | None
    explanation: str | None
    recommendation: RecommendationOut | None
    # Each criterion's sub-score and suggestion, and for a visual the comparison with the real
    # photos: seen, expected and level (none, small, clear) of each aspect.
    criteria: dict[str, Any] | None
    # language, tone and (for a visual) visual_style: match or mismatch.
    brand_findings: dict[str, Any] | None
    # suitability (the reviewer's judgement for Facebook Feed) and compatibility (AdAura's
    # own format check).
    channel_findings: dict[str, Any] | None
    # Up to 5: the rule of the checklist, the element and the concern. Advice only.
    policy_flags: list[dict[str, Any]]
    policy_checklist: str | None
    policy_label: str
    # What it was judged against.
    plan_version_id: UUID
    brand_version: int
    failure_code: str | None
    failure_message: str | None
    # A failed review is asked again by itself at this time; null means a member must ask.
    retry_at: datetime | None
    created_at: datetime
    finished_at: datetime | None


def review_out(review: StoredReview, decision: str | None = None) -> ReviewOut:
    recommendation = None
    if review.recommendation_kind is not None and review.recommendation_text is not None:
        operation = WORKS[RECOMMENDED[review.recommendation_kind][1]].operation
        assert operation is not None  # every recommended work is a paid one
        recommendation = RecommendationOut(
            kind=review.recommendation_kind, text=review.recommendation_text,
            operation=operation, decision=decision)
    failure = review.failure_code
    return ReviewOut(
        id=review.id, version_id=review.version_id, number=review.number,
        status=review.status, reused=review.reused_from is not None, score=review.score,
        explanation=review.explanation, recommendation=recommendation,
        criteria=review.criteria, brand_findings=review.brand_findings,
        channel_findings=review.channel_findings, policy_flags=list(review.policy_flags),
        policy_checklist=review.policy_checklist, policy_label=POLICY_LABEL,
        plan_version_id=review.plan_version_id, brand_version=review.brand_version,
        failure_code=failure,
        failure_message=REVIEW_MESSAGES[review_failure(failure)] if failure else None,
        retry_at=review.retry_at, created_at=review.created_at,
        finished_at=review.finished_at)
