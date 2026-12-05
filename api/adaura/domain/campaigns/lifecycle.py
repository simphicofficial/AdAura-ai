"""The campaign lifecycle (PRD states, DATA-AND-API "Lifecycle and external effects"). Pure.

The same table lives in the ``campaigns_core`` migration as
``adaura.campaign_transition_allowed``, so a write that skips the domain is still refused.
``tests/unit/test_campaign_lifecycle.py`` keeps the two copies equal.
"""

from enum import StrEnum


class CampaignStatus(StrEnum):
    DRAFT = "draft"
    REVIEW = "review"
    SUBMITTING = "submitting"
    SUBMITTED = "submitted"
    PLATFORM_REVIEW = "platform_review"
    SCHEDULED = "scheduled"
    ACTIVE = "active"
    PAUSED = "paused"
    REJECTED = "rejected"
    FAILED = "failed"
    COMPLETED = "completed"


S = CampaignStatus

TRANSITIONS: frozenset[tuple[CampaignStatus, CampaignStatus]] = frozenset(
    {
        # Prepared work is available for formal content review.
        (S.DRAFT, S.REVIEW),
        # Material brief or input change returns to Draft for replanning; G3 starts submitting.
        (S.REVIEW, S.DRAFT),
        (S.REVIEW, S.SUBMITTING),
        (S.SUBMITTING, S.SUBMITTED),
        (S.SUBMITTING, S.FAILED),
        # A recoverable failure resumes the same package, or a changed package returns to Review.
        (S.FAILED, S.SUBMITTING),
        (S.FAILED, S.REVIEW),
        (S.SUBMITTED, S.PLATFORM_REVIEW),
        (S.SUBMITTED, S.REJECTED),
        (S.PLATFORM_REVIEW, S.REJECTED),
        (S.SUBMITTED, S.SCHEDULED),
        (S.SUBMITTED, S.ACTIVE),
        (S.PLATFORM_REVIEW, S.SCHEDULED),
        (S.PLATFORM_REVIEW, S.ACTIVE),
        # A rejected campaign's revision returns to Review.
        (S.REJECTED, S.REVIEW),
        (S.SCHEDULED, S.ACTIVE),
        (S.SCHEDULED, S.PAUSED),
        (S.ACTIVE, S.PAUSED),
        (S.PAUSED, S.SCHEDULED),
        (S.PAUSED, S.ACTIVE),
        (S.SCHEDULED, S.COMPLETED),
        (S.ACTIVE, S.COMPLETED),
        (S.PAUSED, S.COMPLETED),
    }
)

# Before G3: nothing exists at Meta yet, so the campaign's own inputs can still change.
PRE_PUBLISH = frozenset({S.DRAFT, S.REVIEW})
TERMINAL = frozenset({S.COMPLETED})


class TransitionRefused(Exception):
    def __init__(self, current: CampaignStatus, target: CampaignStatus) -> None:
        super().__init__(f"{current.value} -> {target.value}")
        self.current = current
        self.target = target


def can_transition(current: CampaignStatus, target: CampaignStatus) -> bool:
    return (current, target) in TRANSITIONS


def transition(current: CampaignStatus, target: CampaignStatus) -> CampaignStatus:
    """Return ``target`` when the move is allowed, else raise ``TransitionRefused``."""
    if not can_transition(current, target):
        raise TransitionRefused(current, target)
    return target
