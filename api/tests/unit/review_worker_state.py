"""In-memory state for the review worker tests: the delivered set of
``generation_worker_state``, plus the review rows and the reads only the review worker makes."""

from dataclasses import replace
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from generation_worker_state import BUSINESS, CAMPAIGN, State, put, shared
from studio_worker_state import Studio

from adaura.adapters.ai.reviewer import FixtureReviewer
from adaura.adapters.content_state import Snapshot
from adaura.adapters.generations import GenerationSet
from adaura.adapters.reviews import ReviewJob, SetReviews, StoredReview
from adaura.domain.creative.generation import Item, ItemStatus
from adaura.domain.creative.review import (
    Review,
)
from adaura.domain.creative.review_queue import (
    MAX_REVIEWS,
)
from adaura.workers import review as worker
from adaura.workers.backups import Availability, Lineup
from tests.unit.creative_fakes import NOW


class Reviews:
    """A delivered set with its review rows. ``ask`` does what queueing does for one shown
    version; ``run`` delivers the job's message to the worker."""

    def __init__(self, s: State, studio: Studio) -> None:
        self.s = s
        # The studio whose fakes are installed: an item action in a review test runs through it.
        self.studio = studio
        self.rows: dict[UUID, StoredReview] = {}
        self.notices: list[tuple[UUID, str]] = []
        self.reviewer: Any = FixtureReviewer()
        self.backups: tuple[Any, ...] = ()
        self.now = NOW
        self.availability = Availability(lambda: self.now)
        # The business was removed after the review was queued.
        self.removed = False
        # One runtime for the whole test, like one worker process: it remembers the quota.
        self._runtime: worker.ReviewRuntime | None = None

    def ask(self, item: Item) -> UUID:
        """A job and the pending review of the version ``item`` shows now."""
        s = self.s
        assert item.current_version_id is not None and s.campaign.plan_version_id is not None
        number = 1 + sum(1 for r in self.rows.values()
                         if r.version_id == item.current_version_id)
        assert number <= MAX_REVIEWS
        job_id = uuid4()
        s.jobs.append(job_id)
        self.rows[job_id] = StoredReview(
            id=uuid4(), campaign_id=CAMPAIGN, version_id=item.current_version_id,
            number=number, status="pending", job_id=job_id, requested_by=None,
            reused_from=None, score=None, explanation=None, recommendation_kind=None,
            recommendation_text=None, criteria=None, brand_findings=None,
            channel_findings=None, policy_flags=(), policy_checklist=None,
            plan_version_id=s.campaign.plan_version_id, brand_version=1, model=None,
            prompt_version=None, failure_code=None, retry_at=None, created_at=NOW,
            finished_at=None)
        s.job_id, s.job, s.code, s.message = job_id, None, None, None
        s.again(1)
        return job_id

    def turn_to(self, job_id: UUID, attempt: int = 1) -> None:
        """Make ``job_id`` the job being delivered, after another job ran in between."""
        s = self.s
        s.job_id, s.job, s.code, s.message = job_id, None, None, None
        s.again(attempt)

    def review(self, job_id: UUID | None = None) -> StoredReview:
        return self.rows[job_id or self.s.job_id]

    def by_id(self, review_id: UUID) -> StoredReview:
        return next(r for r in self.rows.values() if r.id == review_id)

    def of(self, version_id: UUID) -> StoredReview | None:
        """The latest review of a version."""
        found = [r for r in self.rows.values() if r.version_id == version_id]
        return max(found, key=lambda r: r.number) if found else None

    def end(self, review_id: UUID, **fields: Any) -> bool:
        found = self.by_id(review_id)
        if found.status != "pending":
            return False  # the database ends a review once
        self.rows[found.job_id] = replace(found, finished_at=self.now, **fields)
        return True

    def lineup(self) -> Lineup[Any]:
        return Lineup(self.reviewer, *self.backups, availability=self.availability)

    def runtime(self, **options: Any) -> worker.ReviewRuntime:
        if self._runtime is None or options:
            limit = ({"call_timeout": options.pop("call_timeout")}
                     if "call_timeout" in options else {})
            self._runtime = worker.ReviewRuntime(
                shared(self.s, **limit), self.lineup(), **options)
            self._runtime.calls.clock = lambda: self.now
        self._runtime.reviewers = self.lineup()  # a test may script a new one at any time
        return self._runtime

    async def run(self, job_id: UUID | None = None, **options: Any) -> str:
        return await self.runtime(**options).run(BUSINESS, job_id or self.s.job_id)

    async def do(self, item: Item, **options: Any) -> StoredReview:
        """Queue a review of what ``item`` shows, run its job once and return the review."""
        job_id = self.ask(item)
        await self.run(**options)
        return self.review(job_id)


def install(reviews: Reviews, monkeypatch: pytest.MonkeyPatch) -> None:
    """The review rows and the review worker's own reads, on top of
    ``generation_worker_state``'s fakes, which must be installed first."""
    s = reviews.s

    async def load_review_job(conn: Any, business_id: UUID, job_id: UUID, *,
                              lock: bool = False) -> ReviewJob | None:
        review = reviews.rows.get(job_id)
        if review is None:
            return None
        if lock:
            s.locks.extend(("campaign", "set"))
        version = s.versions.get(review.version_id)
        item = s.items.get(version.item_id) if version else None
        return ReviewJob(BUSINESS, review, Snapshot(s.campaign, 3, "sales"), version, item,
                         s.set, removed=reviews.removed)

    async def finished_review(conn: Any, business_id: UUID,
                              version_id: UUID) -> StoredReview | None:
        return next((r for r in reviews.rows.values()
                     if r.version_id == version_id and r.status == "reviewed"), None)

    async def scoring_model(conn: Any, business_id: UUID, campaign_id: UUID) -> str | None:
        finished = [r for r in reviews.rows.values()
                    if r.status == "reviewed" and r.reused_from is None]
        return finished[-1].model if finished else None

    async def retried_failures(conn: Any, business_id: UUID, version_id: UUID) -> int:
        return sum(1 for r in reviews.rows.values()
                   if r.version_id == version_id and r.status == "review_failed"
                   and r.retry_at is not None)

    async def finish_review(conn: Any, review_id: UUID, review: Review, *, model: str,
                            prompt_version: str, reused_from: UUID | None = None) -> bool:
        return reviews.end(
            review_id, status="reviewed", score=review.score, explanation=review.explanation,
            recommendation_kind=review.recommendation_kind,
            recommendation_text=review.recommendation_text, criteria=review.criteria,
            brand_findings=review.brand_findings, channel_findings=review.channel_findings,
            policy_flags=tuple(flag.to_payload() for flag in review.policy_flags),
            policy_checklist=review.policy_checklist, model=model,
            prompt_version=prompt_version, reused_from=reused_from)

    async def fail_review(conn: Any, review_id: UUID, code: str,
                          retry_at: datetime | None) -> bool:
        return reviews.end(review_id, status="review_failed", failure_code=code,
                           retry_at=retry_at)

    async def skip_review(conn: Any, review_id: UUID) -> bool:
        return reviews.end(review_id, status="skipped")

    async def set_reviews(conn: Any, business_id: UUID, set_id: UUID) -> SetReviews:
        latest = [reviews.of(item.current_version_id) for item in s.items.values()
                  if item.status is ItemStatus.READY and item.current_version_id]
        count = {status: sum(1 for r in latest if r is not None and r.status == status)
                 for status in ("pending", "reviewed", "review_failed")}
        return SetReviews(count["pending"], count["reviewed"], count["review_failed"])

    async def notify_set_reviewed(conn: Any, business_id: UUID, found: GenerationSet,
                                  counts: SetReviews) -> bool:
        assert "set" in s.locks, "the notice is written under the set's lock"
        if counts.pending or not counts.reviewed + counts.failed:
            return False
        if any(job == found.job_id for job, _ in reviews.notices):
            return False
        reviews.notices.append((found.job_id, f"{counts.reviewed}/{counts.failed}"))
        return True

    async def overlay_texts(conn: Any, business_id: UUID, set_id: UUID) -> list[str]:
        return [overlay.text for item in s.visuals() if item.status is ItemStatus.READY
                for overlay in s.shown(item).overlays]

    put(monkeypatch, {
        "load_review_job": load_review_job, "finished_review": finished_review,
        "retried_failures": retried_failures, "scoring_model": scoring_model,
        "finish_review": finish_review,
        "fail_review": fail_review, "skip_review": skip_review, "set_reviews": set_reviews,
        "notify_set_reviewed": notify_set_reviewed, "_overlay_texts": overlay_texts,
    })
