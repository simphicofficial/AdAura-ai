"""When a review may be asked for and when a failed one is tried again
(``domain/creative/review_queue.py``; FR-069, FR-125; owner's condition B)."""

from datetime import UTC, datetime, timedelta

import pytest

from adaura.domain.ai_models import next_daily_reset
from adaura.domain.creative.generation import ItemKind
from adaura.domain.creative.review_queue import (
    MAX_REVIEWS,
    RETRY_LONG,
    RETRY_SHORT,
    REUSED_ORIGINS,
    REVIEW_MESSAGES,
    queue_block,
    retry_at,
    review_failure,
)

VISUAL, COPY = ItemKind.VISUAL, ItemKind.COPY

# Asking for a review, and what a failure is called ------------------------------------------------


@pytest.mark.parametrize(("status", "number", "expected"), [
    (None, 0, None),
    ("pending", 1, "review_in_progress"),
    ("reviewed", 2, "already_reviewed"),
    ("review_failed", 1, None),
    ("skipped", 4, None),
    ("review_failed", MAX_REVIEWS, "too_many_reviews"),
    ("skipped", MAX_REVIEWS, "too_many_reviews"),
    ("reviewed", MAX_REVIEWS, "already_reviewed"),
])
def test_a_version_has_one_review_in_force_and_five_at_most(
        status: str | None, number: int, expected: str | None) -> None:
    assert queue_block(status, number) == expected


@pytest.mark.parametrize(("code", "expected"), [
    ("model_rate_limited", "rate_limited"),
    ("model_quota_exhausted", "quota_exhausted"),
    ("model_unavailable", "provider_unavailable"),
    ("storage_unavailable", "provider_unavailable"),
    ("model_gone", "generation_unavailable"),
    ("model_refused", "review_invalid"),
    ("ai_budget_reached", "ai_budget_reached"),
    ("read_only", "read_only"),
    ("timed_out", "timed_out"),
    ("unexpected_error", "attempts_exhausted"),
    ("anything_else", "attempts_exhausted"),
])
def test_a_workers_failure_reads_as_one_review_failure(code: str, expected: str) -> None:
    assert review_failure(code) == expected
    assert REVIEW_MESSAGES[review_failure(code)]


def test_every_review_failure_has_words_and_only_waitable_ones_are_retried() -> None:
    now = datetime(2026, 12, 8, 12, tzinfo=UTC)
    waitable = {code for code in REVIEW_MESSAGES
                if retry_at(code, 0, now, now + timedelta(hours=12)) is not None}
    assert waitable == {"rate_limited", "provider_unavailable", "quota_exhausted",
                        "ai_budget_reached", "timed_out"}


def test_only_a_copy_of_its_parent_reuses_the_parents_judgement() -> None:
    assert frozenset({"cropped", "overlay", "restored"}) == REUSED_ORIGINS


# Trying again ----------------------------------------------------------------------------------

NOW = datetime(2026, 12, 8, 14, 30, tzinfo=UTC)
CAP_RESET = datetime(2026, 12, 9, tzinfo=UTC)


def test_the_providers_daily_quota_is_waited_out_until_just_after_its_reset() -> None:
    assert next_daily_reset(NOW) == datetime(2026, 12, 9, 8, 5, tzinfo=UTC)
    assert next_daily_reset(datetime(2026, 12, 8, 3, tzinfo=UTC)) == datetime(
        2026, 12, 8, 8, 5, tzinfo=UTC)
    # Exactly at the reset time the next one is a day later: always after ``now``.
    at_reset = datetime(2026, 12, 8, 8, 5, tzinfo=UTC)
    assert next_daily_reset(at_reset) == at_reset + timedelta(days=1)
    # Midnight Pacific is 07:00 UTC in summer and 08:00 in winter; both are before 08:05.
    for month in (1, 7):
        day = datetime(2026, month, 15, 8, 4, tzinfo=UTC)
        assert next_daily_reset(day) == day + timedelta(minutes=1)


@pytest.mark.parametrize(("code", "earlier", "expected"), [
    ("ai_budget_reached", 0, CAP_RESET),
    ("ai_budget_reached", 3, CAP_RESET),
    ("quota_exhausted", 0, next_daily_reset(NOW)),
    ("quota_exhausted", 2, next_daily_reset(NOW)),
    ("rate_limited", 0, NOW + RETRY_SHORT),
    ("rate_limited", 1, NOW + RETRY_LONG),
    # A rate limit nobody could classify climbs to the reset time by itself.
    ("rate_limited", 2, next_daily_reset(NOW)),
    ("rate_limited", 4, next_daily_reset(NOW)),
    ("provider_unavailable", 0, NOW + RETRY_SHORT),
    ("provider_unavailable", 1, NOW + RETRY_LONG),
    ("provider_unavailable", 3, NOW + RETRY_LONG),
    ("timed_out", 0, NOW + RETRY_SHORT),
    # Waiting does not help these: only a member may ask again.
    ("review_invalid", 0, None),
    ("ai_paused", 0, None),
    ("generation_unavailable", 0, None),
    ("read_only", 0, None),
    ("attempts_exhausted", 0, None),
    ("anything_else", 0, None),
])
def test_a_failed_review_is_retried_only_when_waiting_can_help(
        code: str, earlier: int, expected: datetime | None) -> None:
    assert retry_at(code, earlier, NOW, CAP_RESET) == expected
    assert expected is None or expected > NOW
