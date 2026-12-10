"""When a review may be asked for, and when a failed one is tried again (FR-069, FR-125; the
owner's condition B on the P3.4 plan). Pure: no I/O.

One place decides three things, for the worker, the scheduler's sweep and "review again":

* ``queue_block``: a version has one review in force or under way at a time and at most
  ``MAX_REVIEWS`` in all, so free actions cannot spend review calls without limit;
* ``review_failure``: how a provider's or a worker's failure code reads on a failed review;
* ``retry_at``: when the scheduler may queue a new review after a failure. A daily limit
  waits for its reset time and is never retried every few minutes. ``None`` means only a
  member may ask again.

What must stay true: no failure is retried without a stored time, and every retry stays
inside ``MAX_REVIEWS``.
"""

from datetime import UTC, datetime, time, timedelta
from typing import Literal, get_args

# How often one version may be reviewed, retries and "review again" together.
MAX_REVIEWS = 5


# Asking for a review ---------------------------------------------------------------------------


def queue_block(status: str | None, number: int) -> str | None:
    """Why the next review of a version may not be queued, from its latest review (``None``
    status: it has none). A version has one review in force or under way at a time, and at
    most ``MAX_REVIEWS`` in all, so free actions cannot spend without limit."""
    if status == "pending":
        return "review_in_progress"
    if status == "reviewed":
        return "already_reviewed"
    if number >= MAX_REVIEWS:
        return "too_many_reviews"
    return None


# Failed reviews and when to try again ----------------------------------------------------------

ReviewFailure = Literal[
    "review_invalid", "rate_limited", "provider_unavailable", "quota_exhausted",
    "ai_budget_reached", "ai_paused", "generation_unavailable", "read_only", "timed_out",
    "attempts_exhausted",
]
# How a provider's or a worker's failure code reads as a review failure. Anything unlisted
# is ``attempts_exhausted``: the member may ask again, the scheduler does not.
_FAILURES: dict[str, ReviewFailure] = {
    "model_rate_limited": "rate_limited", "model_quota_exhausted": "quota_exhausted",
    "model_unavailable": "provider_unavailable", "storage_unavailable": "provider_unavailable",
    "model_gone": "generation_unavailable", "model_refused": "review_invalid",
    "model_output_invalid": "review_invalid",
}
_OWN: frozenset[str] = frozenset(get_args(ReviewFailure))
# What a member reads next to a review that failed.
REVIEW_MESSAGES: dict[ReviewFailure, str] = {
    "review_invalid": "The review could not be read. Ask for a new review.",
    "rate_limited": "The reviewer was too busy. We will try again shortly.",
    "provider_unavailable": "The reviewer did not respond. We will try again shortly.",
    "quota_exhausted": "The reviewer's daily limit is used up. We will try again after it"
                       " resets.",
    "ai_budget_reached": "Today's AI limit for this business was reached. We will try again"
                         " tomorrow.",
    "ai_paused": "Reviews are paused for today. Ask for a new review later.",
    "generation_unavailable": "Reviews are not available right now. Ask for a new review"
                              " later.",
    "read_only": "The business is read-only, so nothing was reviewed.",
    "timed_out": "The review took too long. We will try again shortly.",
    "attempts_exhausted": "The review did not finish. Ask for a new review.",
}
# A version of one of these origins shows the picture or the text of its parent version (a
# crop or an overlay of it, or the same thing restored), so the parent's judgement is reused
# and only our own checks are computed again. No model call is spent on it.
REUSED_ORIGINS = frozenset({"cropped", "overlay", "restored"})


def review_failure(code: str) -> ReviewFailure:
    if code in _OWN:
        return code  # type: ignore[return-value]
    return _FAILURES.get(code, "attempts_exhausted")


RETRY_SHORT = timedelta(minutes=15)
RETRY_LONG = timedelta(hours=1)
# The provider's daily quota resets at midnight Pacific time: 07:00 UTC in summer and 08:00 in
# winter. Five past eight is just after it in both.
PROVIDER_RESET = time(8, 5, tzinfo=UTC)


def provider_reset(now: datetime) -> datetime:
    """The next time the provider's daily quota has surely been reset, always after ``now``."""
    today = datetime.combine(now.astimezone(UTC).date(), PROVIDER_RESET)
    return today if today > now else today + timedelta(days=1)


def retry_at(code: str, earlier: int, now: datetime, cap_reset: datetime) -> datetime | None:
    """When the scheduler may queue a new review after this failure, or ``None`` when only a
    member may ask again. ``earlier`` counts this version's earlier failed reviews that were
    retried; ``cap_reset`` is when our own daily cap opens again.

    A daily limit waits for its reset. A rate limit we could not classify climbs by itself to
    the provider's reset time, so a used-up daily quota is never retried all day even when the
    provider's answer does not say which limit it was."""
    if code == "ai_budget_reached":
        return cap_reset
    if code == "quota_exhausted":
        return provider_reset(now)
    if code not in ("rate_limited", "provider_unavailable", "timed_out"):
        return None
    if earlier == 0:
        return now + RETRY_SHORT
    if earlier == 1 or code != "rate_limited":
        return now + RETRY_LONG
    return provider_reset(now)
