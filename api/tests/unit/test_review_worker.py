"""The review worker (FR-069 to FR-075, FR-126; D44, owner's condition B): what one review of
one version stores, when no model is called, and what a failure leaves for the scheduler. The
review rules, the format rules and the fixture reviewer run for real."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from generation_worker_state import BUSINESS, PRODUCT, State, encode, run
from generation_worker_state import install as install_state
from PIL import Image
from review_worker_state import Reviews, install
from studio_worker_state import Studio
from studio_worker_state import install as install_studio

from adaura.adapters.ai.reviewer import (
    FIXTURE_MODEL,
    PROMPT_VERSION,
    FixtureReviewer,
    ReviewerError,
    ReviewRequest,
    ReviewResult,
    UnavailableReviewer,
)
from adaura.adapters.reviews import Due
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.campaigns.jobs import FailureClass, JobStatus
from adaura.domain.creative.assets import ContentType, Rendition, object_key
from adaura.domain.creative.generation import Item, ItemKind
from adaura.domain.creative.overlays import Overlay, OverlayKind
from adaura.domain.creative.review import (
    LANGUAGE_CAP,
    NUMBER_CAP,
    POLICY_CHECKLIST,
    RUBRIC,
)
from adaura.domain.creative.review_queue import (
    RETRY_LONG,
    RETRY_SHORT,
)
from adaura.domain.creative.studio import Action, Crop
from adaura.workers import review as worker
from tests.unit.creative_fakes import NOW

pytestmark = pytest.mark.anyio
BUSY = ReviewerError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
DOWN = ReviewerError(FailureClass.TRANSIENT, "model_unavailable", "down")
USED_UP = ReviewerError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "daily")
GONE = ReviewerError(FailureClass.INVALID_INPUT, "model_gone", "gone")
REFUSED = ReviewerError(FailureClass.INVALID_INPUT, "model_refused", "no")
MIDNIGHT = datetime(2026, 12, 8, tzinfo=UTC)
PROVIDER_RESET = datetime(2026, 12, 8, 8, 5, tzinfo=UTC)


PRODUCT_PREVIEW = object_key(BUSINESS, PRODUCT, Rendition.PREVIEW, ContentType.PNG)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
async def reviews(monkeypatch: pytest.MonkeyPatch) -> Reviews:
    """A finished set: four visuals and three texts, none reviewed yet."""
    s = State()
    s.files[PRODUCT] = replace(s.files[PRODUCT], preview_key=PRODUCT_PREVIEW)
    s.storage.files[PRODUCT_PREVIEW] = encode(Image.new("RGB", (800, 1000), "maroon"))
    install_state(s, monkeypatch)
    assert await run(s) == "succeeded"
    studio = Studio(s)
    install_studio(studio, monkeypatch)
    made = Reviews(s, studio)
    install(made, monkeypatch)
    return made


def visual(reviews: Reviews, slot: int = 1) -> Item:
    return reviews.s.item(ItemKind.VISUAL, slot)


def text(reviews: Reviews, slot: int = 1) -> Item:
    return reviews.s.item(ItemKind.COPY, slot)


def review_calls(reviews: Reviews) -> int:
    """Provider calls that were metered as reviews."""
    return sum(1 for record in reviews.s.usage if record.capability == "review")


async def act(reviews: Reviews, action: Action, item: Item, params: dict[str, Any]) -> Item:
    """A studio action on ``item``, finished; returns the item as it stands after it."""
    assert await reviews.studio.do(action, item, params) == "succeeded"
    return reviews.s.items[item.id]


# A review ---------------------------------------------------------------------------------------


async def test_a_text_gets_a_score_a_reason_and_exactly_one_recommendation(
        reviews: Reviews) -> None:
    s, item = reviews.s, text(reviews)
    stored = await reviews.do(item)
    assert (s.job, stored.status) == (JobStatus.SUCCEEDED, "reviewed")
    assert stored.score is not None and 1 <= stored.score <= 10
    assert stored.explanation and stored.recommendation_text
    assert stored.recommendation_kind == "rewrite"
    assert stored.criteria is not None and stored.criteria["rubric"] == RUBRIC
    assert set(stored.brand_findings or {}) == {"language", "tone"}
    assert set(stored.channel_findings or {}) == {"suitability", "compatibility"}
    assert stored.policy_checklist == POLICY_CHECKLIST
    assert (stored.model, stored.prompt_version) == (FIXTURE_MODEL, PROMPT_VERSION)
    assert stored.reused_from is None and stored.retry_at is None
    request = reviews.reviewer.calls[0]
    assert request.kind is ItemKind.COPY and request.image is None
    assert request.copy == s.shown(item).copy and request.key_message
    # One provider call, one usage row under the review's own key.
    assert review_calls(reviews) == 1
    assert s.usage[-1].operation_key == worker.review_key(stored.id)
    assert ("review_ready", "reviewed") in s.progress


async def test_a_picture_is_reviewed_from_its_preview_with_the_words_drawn_on_it(
        reviews: Reviews) -> None:
    item = await act(reviews, Action.OVERLAY, visual(reviews),
                     {"overlay": Overlay(OverlayKind.DISCOUNT, "30% OFF").to_payload()})
    stored = await reviews.do(item)
    assert stored.status == "reviewed"
    assert stored.recommendation_kind in ("instruct", "regenerate")
    assert set(stored.brand_findings or {}) == {"language", "tone", "visual_style"}
    request = reviews.reviewer.calls[0]
    assert request.kind is ItemKind.VISUAL and request.copy is None
    # The preview is a JPEG, whatever the picture itself is.
    assert request.image and request.image_type == "image/jpeg"
    assert request.image.startswith(b"\xff\xd8")
    assert request.product_photo is not None and request.fitting is None
    assert request.product_photo.data == reviews.s.storage.files[PRODUCT_PREVIEW]
    assert request.treatment == "studio"
    assert set((stored.criteria or {})["comparison"]) == {a.value for a in request.aspects}
    assert request.overlays == ("30% OFF",)
    assert (stored.channel_findings or {})["compatibility"]["overlay_coverage"] > 0


async def test_a_picture_is_judged_without_a_product_photo_that_was_removed(
        reviews: Reviews) -> None:
    reviews.s.files[PRODUCT] = replace(reviews.s.files[PRODUCT], removed=True)
    stored = await reviews.do(visual(reviews))
    assert stored.status == "reviewed" and reviews.reviewer.calls[0].product_photo is None
    assert set((stored.criteria or {})["comparison"]) == {
        "setting", "writing", "realism"}


async def test_the_reviewer_is_never_called_inside_a_transaction(reviews: Reviews) -> None:
    s = reviews.s

    class Watching(FixtureReviewer):
        async def review(self, request: ReviewRequest) -> ReviewResult:
            assert s.open_transactions == 0, "a model call inside a transaction"
            return await super().review(request)

    reviews.reviewer = Watching()
    assert (await reviews.do(visual(reviews))).status == "reviewed"


async def test_the_review_and_the_job_end_under_the_campaigns_and_the_sets_lock(
        reviews: Reviews) -> None:
    s = reviews.s
    s.locks.clear()
    await reviews.do(text(reviews))
    assert s.locks[-2:] == ["campaign", "set"]


# What the reviewer writes is read strictly -------------------------------------------------------


async def test_an_unreadable_answer_gets_one_corrected_call(reviews: Reviews) -> None:
    reviews.reviewer = FixtureReviewer(["invalid"])
    stored = await reviews.do(text(reviews))
    assert stored.status == "reviewed"
    first, second = reviews.reviewer.calls
    assert first.feedback is None and second.feedback and "not usable" in second.feedback
    assert review_calls(reviews) == 2


@pytest.mark.parametrize("bad", [
    "invalid",
    {"criteria": {"clarity": {"score": 11, "suggestion": "Shorten it."}}},
    {"explanation": "See https://example.com for more."},
])
async def test_two_unusable_answers_fail_the_review_and_are_not_retried(
        reviews: Reviews, bad: Any) -> None:
    s = reviews.s
    reviews.reviewer = FixtureReviewer([bad, bad])
    stored = await reviews.do(text(reviews))
    assert (stored.status, stored.failure_code) == ("review_failed", "review_invalid")
    assert stored.score is None and stored.retry_at is None
    assert (s.job, s.code) == (JobStatus.FAILED, "review_invalid")
    assert review_calls(reviews) == 2 and s.retries == []
    assert ("review_failed", "review_invalid") in s.progress


async def test_a_language_mismatch_caps_the_score(reviews: Reviews) -> None:
    reviews.reviewer = FixtureReviewer([{"language": "mismatch"}])
    stored = await reviews.do(text(reviews))
    assert stored.score is not None and stored.score <= LANGUAGE_CAP
    assert (stored.brand_findings or {})["language"] == "mismatch"


async def test_a_number_the_business_never_gave_is_reported_and_caps_the_score(
        reviews: Reviews) -> None:
    s, item = reviews.s, text(reviews)
    shown = s.shown(item)
    s.versions[shown.id] = replace(shown, copy={**(shown.copy or {}),
                                               "headline": "Now 55% off"})
    stored = await reviews.do(item)
    assert (stored.brand_findings or {})["unverified_numbers"] == ["55"]
    assert stored.score is not None and stored.score <= NUMBER_CAP


async def test_a_discount_the_member_drew_on_a_picture_is_a_known_number(
        reviews: Reviews) -> None:
    s = reviews.s
    await act(reviews, Action.OVERLAY, visual(reviews),
              {"overlay": Overlay(OverlayKind.DISCOUNT, "55% OFF").to_payload()})
    item = text(reviews)
    shown = s.shown(item)
    s.versions[shown.id] = replace(shown, copy={**(shown.copy or {}),
                                               "headline": "Now 55% off"})
    stored = await reviews.do(item)
    assert "unverified_numbers" not in (stored.brand_findings or {})


async def test_a_listed_phrase_is_flagged_by_our_code_whatever_the_reviewer_said(
        reviews: Reviews) -> None:
    s, item = reviews.s, text(reviews)
    shown = s.shown(item)
    s.versions[shown.id] = replace(shown, copy={**(shown.copy or {}),
                                               "headline": "Guaranteed results"})
    stored = await reviews.do(item)
    assert [(flag["rule"], flag["element"], flag["source"]) for flag in stored.policy_flags] \
        == [("guaranteed_results", "headline", "check")]
    assert stored.status == "reviewed"  # a flag is advice: it never blocks


# No model call where our code can decide ---------------------------------------------------------


@pytest.mark.parametrize(("action", "params"), [
    (Action.OVERLAY, {"overlay": Overlay(OverlayKind.CTA, "Shop now").to_payload()}),
    (Action.CROP, {"crop": Crop("1:1").to_payload()}),
])
async def test_a_crop_or_an_overlay_reuses_the_review_of_its_source(
        reviews: Reviews, action: Action, params: dict[str, Any]) -> None:
    source = await reviews.do(visual(reviews))
    calls = review_calls(reviews)
    item = await act(reviews, action, visual(reviews), params)
    stored = await reviews.do(item)
    assert stored.status == "reviewed" and stored.reused_from == source.id
    assert stored.version_id != source.version_id
    assert (stored.model, stored.prompt_version) == (source.model, source.prompt_version)
    assert stored.explanation == source.explanation
    assert (stored.criteria or {})["scores"] == (source.criteria or {})["scores"]
    # No provider call and no usage row: the judgement is the source's, the checks are ours.
    assert review_calls(reviews) == calls and len(reviews.reviewer.calls) == 1


async def test_an_overlays_own_words_are_checked_again_on_reuse(reviews: Reviews) -> None:
    source = await reviews.do(visual(reviews))
    assert source.policy_flags == ()
    item = await act(reviews, Action.OVERLAY, visual(reviews), {
        "overlay": Overlay(OverlayKind.LIMITED_OFFER, "Guaranteed results").to_payload()})
    stored = await reviews.do(item)
    assert stored.reused_from == source.id
    assert [(flag["rule"], flag["element"]) for flag in stored.policy_flags] == [
        ("guaranteed_results", "overlay")]
    assert (stored.channel_findings or {})["compatibility"]["overlay_coverage"] > 0


async def test_a_restored_text_reuses_the_review_it_had(reviews: Reviews) -> None:
    s, item = reviews.s, text(reviews)
    first = s.shown(item)
    source = await reviews.do(item)
    edited = {**(first.copy or {}), "headline": "A calmer headline"}
    item = await act(reviews, Action.EDIT, item, {"copy": edited})
    assert (await reviews.do(item)).reused_from is None  # new words need a new judgement
    calls = review_calls(reviews)
    item = await act(reviews, Action.RESTORE, item, {"version_id": str(first.id)})
    stored = await reviews.do(item)
    assert stored.reused_from == source.id and stored.score == source.score
    assert review_calls(reviews) == calls


async def test_a_derivative_of_an_unreviewed_picture_gets_a_normal_review(
        reviews: Reviews) -> None:
    item = await act(reviews, Action.CROP, visual(reviews), {"crop": Crop("1:1").to_payload()})
    stored = await reviews.do(item)
    assert stored.status == "reviewed" and stored.reused_from is None
    assert review_calls(reviews) == 1


async def test_a_version_no_longer_shown_is_skipped_without_a_call(reviews: Reviews) -> None:
    s, item = reviews.s, text(reviews)
    job = reviews.ask(item)
    await act(reviews, Action.EDIT, item,
              {"copy": {**(s.shown(item).copy or {}), "headline": "Another headline"}})
    reviews.turn_to(job)
    assert await reviews.run(job) == "succeeded"
    assert reviews.review(job).status == "skipped"
    assert reviews.reviewer.calls == [] and review_calls(reviews) == 0


async def test_a_version_that_changes_during_the_call_is_skipped(reviews: Reviews) -> None:
    s, item = reviews.s, visual(reviews)

    class Moving(FixtureReviewer):
        async def review(self, request: ReviewRequest) -> ReviewResult:
            s.items[item.id] = replace(s.items[item.id], current_version_id=uuid4())
            return await super().review(request)

    reviews.reviewer = Moving()
    stored = await reviews.do(item)
    assert stored.status == "skipped" and stored.score is None
    assert s.job is JobStatus.SUCCEEDED


async def test_a_stale_set_is_not_reviewed(reviews: Reviews) -> None:
    s = reviews.s
    s.campaign = replace(s.campaign, images=(uuid4(),))
    stored = await reviews.do(text(reviews))
    assert stored.status == "skipped" and reviews.reviewer.calls == []


async def test_a_removed_business_is_not_reviewed(reviews: Reviews) -> None:
    """Nobody can approve its content any more, so no model call is spent on it."""
    reviews.removed = True
    stored = await reviews.do(text(reviews))
    assert stored.status == "skipped" and reviews.reviewer.calls == []
    assert reviews.s.job is JobStatus.SUCCEEDED and review_calls(reviews) == 0


# Failures and when to try again (owner's condition B) --------------------------------------------


async def test_a_read_only_business_is_not_reviewed_and_not_retried(reviews: Reviews) -> None:
    reviews.s.writable = False
    stored = await reviews.do(text(reviews))
    assert (stored.status, stored.failure_code, stored.retry_at) == (
        "review_failed", "read_only", None)
    assert reviews.reviewer.calls == []


async def test_our_own_daily_cap_waits_for_midnight_utc(reviews: Reviews) -> None:
    reviews.s.spend = Spend(10**6, 0, 0)
    stored = await reviews.do(text(reviews))
    assert (stored.status, stored.failure_code) == ("review_failed", "ai_budget_reached")
    assert stored.retry_at == MIDNIGHT and reviews.reviewer.calls == []


async def test_a_paused_platform_is_left_to_the_member(reviews: Reviews) -> None:
    reviews.s.spend = Spend(0, 0, 10**12)
    stored = await reviews.do(text(reviews))
    assert (stored.failure_code, stored.retry_at) == ("ai_paused", None)
    assert reviews.reviewer.calls == []


async def test_a_switched_off_reviewer_fails_without_a_call_or_a_retry(
        reviews: Reviews) -> None:
    reviews.reviewer = UnavailableReviewer()
    stored = await reviews.do(text(reviews))
    assert (stored.failure_code, stored.retry_at) == ("generation_unavailable", None)
    assert review_calls(reviews) == 0 and reviews.s.retries == []


async def test_a_refusal_is_not_retried(reviews: Reviews) -> None:
    reviews.reviewer = FixtureReviewer([REFUSED])
    stored = await reviews.do(text(reviews))
    assert (stored.failure_code, stored.retry_at) == ("review_invalid", None)
    assert review_calls(reviews) == 1


@pytest.mark.parametrize(("error", "code"), [
    (BUSY, "rate_limited"), (DOWN, "provider_unavailable")])
async def test_a_rate_limit_or_an_outage_is_retried_by_the_job_first(
        reviews: Reviews, error: ReviewerError, code: str) -> None:
    s = reviews.s
    reviews.reviewer = FixtureReviewer([error, error, error])
    job = reviews.ask(text(reviews))
    assert await reviews.run(job) == "retrying"
    assert reviews.review(job).status == "pending"  # nothing is stored while the job retries
    s.again(2)
    assert await reviews.run(job) == "retrying"
    s.again(3)
    assert await reviews.run(job) == "failed"
    stored = reviews.review(job)
    assert (stored.status, stored.failure_code) == ("review_failed", code)
    assert stored.retry_at == NOW + RETRY_SHORT
    assert s.code == code and review_calls(reviews) == 3


async def test_the_wait_climbs_by_itself_to_the_providers_reset(reviews: Reviews) -> None:
    """A 429 we could not tell from a daily quota is never retried all day (gap A3)."""
    s, item = reviews.s, text(reviews)
    waits = []
    for _ in range(3):
        reviews.reviewer = FixtureReviewer([BUSY])
        job = reviews.ask(item)
        s.again(3)  # the job's last attempt
        assert await reviews.run(job) == "failed"
        waits.append(reviews.review(job).retry_at)
    assert waits == [NOW + RETRY_SHORT, NOW + RETRY_LONG, PROVIDER_RESET]


async def test_a_used_up_daily_quota_stops_every_review_call_until_the_reset(
        reviews: Reviews) -> None:
    s = reviews.s
    reviews.reviewer = FixtureReviewer([USED_UP])
    first = await reviews.do(text(reviews, 1))
    assert (first.status, first.failure_code) == ("review_failed", "quota_exhausted")
    assert first.retry_at == PROVIDER_RESET
    assert s.retries == [], "the job does not spend its retries on a daily quota"
    assert review_calls(reviews) == 1
    # The next review, same process: no call at all, the same time to try again.
    second = await reviews.do(text(reviews, 2))
    assert (second.failure_code, second.retry_at) == ("quota_exhausted", PROVIDER_RESET)
    assert len(reviews.reviewer.calls) == 1 and review_calls(reviews) == 1
    # A crop of a reviewed picture needs no call, so the quota does not stop it.
    # After the reset the calls start again.
    reviews.now = PROVIDER_RESET + timedelta(minutes=1)
    third = await reviews.do(text(reviews, 3))
    assert third.status == "reviewed" and len(reviews.reviewer.calls) == 2


# Backups, and one model for one campaign ---------------------------------------------------------


def named(model: str, *script: Any) -> FixtureReviewer:
    reviewer = FixtureReviewer(script)
    reviewer.model = model
    return reviewer


async def test_a_backup_scores_the_whole_campaign_once_it_has_begun(reviews: Reviews) -> None:
    """Scores of two models are not comparable, so the first one stays out of it."""
    first, backup = named("first", BUSY), named("backup")
    reviews.reviewer, reviews.backups = first, (backup,)
    for slot in (1, 2, 3):
        stored = await reviews.do(text(reviews, slot))
        assert (stored.status, stored.model) == ("reviewed", "backup")
    assert (len(first.calls), len(backup.calls)) == (1, 3)
    assert [u.model for u in reviews.s.usage if u.capability == "review"] == [
        "first", "backup", "backup", "backup"]


async def test_a_scored_campaign_waits_for_its_model_instead_of_a_backup(
        reviews: Reviews) -> None:
    first, backup = named("first", {}, BUSY, USED_UP), named("backup")
    reviews.reviewer, reviews.backups = first, (backup,)
    assert (await reviews.do(text(reviews, 1))).model == "first"
    job = reviews.ask(text(reviews, 2))
    assert await reviews.run(job) == "retrying"
    reviews.s.again(2)
    assert await reviews.run(job) == "failed"
    spent = reviews.review(job)
    assert (spent.failure_code, spent.retry_at) == ("quota_exhausted", PROVIDER_RESET)
    # Known to be used up: the next one waits for the same time without a call.
    assert (await reviews.do(text(reviews, 3))).retry_at == PROVIDER_RESET
    assert len(first.calls) == 3 and backup.calls == []


async def test_a_judgement_of_another_model_is_dropped_when_reviews_run_side_by_side(
        reviews: Reviews) -> None:
    """Two reviews start before either is stored: the first model answers one of them and is
    busy for the other. The backup's score must not stand beside the first model's."""
    slow = reviews.ask(text(reviews, 1))
    quick = reviews.ask(text(reviews, 2))
    first = named("first", BUSY)

    class Backup(FixtureReviewer):
        async def review(self, request: ReviewRequest) -> ReviewResult:
            if not self.calls:  # meanwhile the other review ends with the first model
                row = reviews.rows[quick]
                reviews.rows[quick] = replace(row, status="reviewed", model="first",
                                              finished_at=NOW, score=7)
            return await super().review(request)

    backup = Backup()
    backup.model = "backup"
    reviews.reviewer, reviews.backups = first, (backup,)
    reviews.turn_to(slow)
    assert await reviews.run(slow) == "retrying"
    assert reviews.review(slow).status == "pending" and reviews.s.retries == ["scorer_changed"]
    reviews.s.again(2)
    assert await reviews.run(slow) == "succeeded"
    assert reviews.review(slow).model == "first" and len(backup.calls) == 1


async def test_a_dropped_judgement_on_the_last_attempt_is_tried_again_later(
        reviews: Reviews) -> None:
    job = reviews.ask(text(reviews, 1))
    other = reviews.ask(text(reviews, 2))

    class Backup(FixtureReviewer):
        async def review(self, request: ReviewRequest) -> ReviewResult:
            reviews.rows[other] = replace(reviews.rows[other], status="reviewed",
                                          model="first", finished_at=NOW, score=7)
            return await super().review(request)

    reviews.reviewer, reviews.backups = named("first", BUSY), (Backup(),)
    reviews.turn_to(job, attempt=3)
    assert await reviews.run(job) == "failed"
    stored = reviews.review(job)
    assert (stored.failure_code, stored.retry_at) == ("provider_unavailable", NOW + RETRY_SHORT)


@pytest.mark.parametrize("why", ["gone", "not configured"])
async def test_a_campaign_goes_on_when_its_model_no_longer_exists(reviews: Reviews,
                                                                  why: str) -> None:
    reviews.reviewer = named("first")
    assert (await reviews.do(text(reviews, 1))).model == "first"
    backup = named("backup")
    if why == "gone":
        reviews.reviewer, reviews.backups = named("first", GONE), (backup,)
    else:
        reviews.reviewer = backup
    for slot in (2, 3):
        stored = await reviews.do(text(reviews, slot))
        assert (stored.status, stored.model) == ("reviewed", "backup")
    assert len(backup.calls) == 2


async def test_a_call_that_hangs_is_cut_off_and_retried(reviews: Reviews) -> None:
    import asyncio

    class Hanging(FixtureReviewer):
        async def review(self, request: ReviewRequest) -> ReviewResult:
            await asyncio.sleep(5)
            return await super().review(request)

    reviews.reviewer = Hanging()
    job = reviews.ask(text(reviews))
    assert await reviews.run(job, call_timeout=0.05) == "retrying"
    assert reviews.review(job).status == "pending"
    assert reviews.s.usage[-1].outcome == "error"


# Crashes and reruns ------------------------------------------------------------------------------


async def test_a_rerun_after_the_review_was_stored_does_nothing_twice(reviews: Reviews) -> None:
    s = reviews.s
    job = reviews.ask(text(reviews))
    await reviews.run(job)
    stored = reviews.review(job)
    s.job = None
    s.again(2)
    assert await reviews.run(job) == "succeeded"
    assert reviews.review(job) == stored and review_calls(reviews) == 1


async def test_a_failed_review_met_again_fails_its_job_the_same_way(reviews: Reviews) -> None:
    s = reviews.s
    reviews.reviewer = FixtureReviewer(["invalid", "invalid"])
    job = reviews.ask(text(reviews))
    await reviews.run(job)
    s.job = None
    s.again(2)
    assert await reviews.run(job) == "failed"
    assert s.code == "review_invalid" and review_calls(reviews) == 2


async def test_a_review_that_is_gone_fails_its_job(reviews: Reviews) -> None:
    s = reviews.s
    job = reviews.ask(text(reviews))
    del reviews.rows[job]
    assert await reviews.run(job) == "failed"
    assert s.code == "gone"


# One notice per set (FR-126) ---------------------------------------------------------------------


async def test_the_member_is_told_once_when_the_last_review_of_the_set_ends(
        reviews: Reviews) -> None:
    s = reviews.s
    assert s.set is not None
    jobs = [reviews.ask(item) for item in (*s.visuals(), *s.texts())]
    reviews.reviewer = FixtureReviewer(["invalid", "invalid"])  # the first review fails
    for job in jobs[:-1]:
        reviews.turn_to(job)
        await reviews.run(job)
        assert reviews.notices == []  # others are still pending
    reviews.turn_to(jobs[-1])
    await reviews.run(jobs[-1])
    assert reviews.notices == [(s.set.job_id, f"{len(jobs) - 1}/1")]
    # A later review of an edited item ends silently.
    item = text(reviews)
    item = await act(reviews, Action.EDIT, item,
                     {"copy": {**(s.shown(item).copy or {}), "headline": "A new headline"}})
    await reviews.do(item)
    assert len(reviews.notices) == 1


# The scheduler's pass ----------------------------------------------------------------------------


async def test_the_scheduler_ends_dead_reviews_and_queues_due_ones(
        monkeypatch: pytest.MonkeyPatch) -> None:
    business, stuck, due = uuid4(), [uuid4(), uuid4()], [
        Due(uuid4(), uuid4(), uuid4()) for _ in range(3)]
    seen: dict[str, list[Any]] = {"ended": [], "queued": [], "limits": []}

    async def stuck_reviews(pool: Any, limit: int) -> list[Any]:
        seen["limits"].append(limit)
        return [(business, review) for review in stuck]

    async def due_reviews(pool: Any, limit: int) -> list[Due]:
        seen["limits"].append(limit)
        return due

    async def close_orphaned_review(pool: Any, business_id: Any, review_id: Any,
                                    now: datetime) -> bool:
        assert now == NOW
        seen["ended"].append(review_id)
        if review_id == stuck[1]:
            raise RuntimeError("one bad row")
        return True

    async def queue_due_review(pool: Any, found: Due) -> bool:
        seen["queued"].append(found)
        return found is not due[2]  # the third was queued by someone else meanwhile

    monkeypatch.setattr(worker, "stuck_reviews", stuck_reviews)
    monkeypatch.setattr(worker, "due_reviews", due_reviews)
    monkeypatch.setattr(worker, "close_orphaned_review", close_orphaned_review)
    monkeypatch.setattr(worker, "queue_due_review", queue_due_review)
    counts = await worker.reconcile_reviews(None, clock=lambda: NOW)  # type: ignore[arg-type]
    assert counts == {"ended": 1, "queued": 2, "errors": 1}
    assert seen["ended"] == stuck and seen["queued"] == due
    assert seen["limits"] == [worker.RECONCILE_LIMIT, worker.RECONCILE_LIMIT]
