"""Review one version of an ad item (FR-069 to FR-075, FR-126; D44).

One task, ``adaura.creative.review``, on the batch pool. One attempt:

1. Read the review with its campaign, set, item and version, and decide before any cost:
   a version nobody shows any more is skipped; a read-only business, a reached cap or a
   used-up provider quota ends the review as failed with the time to try again.
2. A crop, an overlay or a restored version reuses the judgement of the version it was made
   from: our own checks are computed again and no model is called.
3. Otherwise call the reviewer with no transaction open, read the answer strictly and, when
   it cannot be read, call once more saying what was wrong.
4. In one transaction, with the campaign and the set locked in that order: end the review,
   write the progress event, tell the member who asked for the set when its last review
   ended, and end the job.

What must stay true:

* A review is ended exactly once (the database refuses a second ending), and the job ends in
  the same transaction, so a rerun after a crash finds the review ended and does nothing.
* The score, the one recommendation and every finding are computed by our code
  (``domain/creative/review.py``) from the reviewer's raw answer. Nothing the reviewer wrote
  is stored unread.
* A rate limit or an outage is retried by the job. Only when the job's attempts are used up
  is the review stored as failed, with ``retry_at``; the scheduler queues the next one then.
* A used-up daily quota is never retried by the job. When no reviewer is left, this process
  makes no review call until the first reset; reviews that start meanwhile fail at once with
  the same ``retry_at`` (owner's condition B).
* The scores of one campaign come from one model (D58). The first finished review decides which;
  after that the others keep to it and wait for it instead of asking a backup. Reviews run side
  by side, so this is checked again under the campaign's lock: a judgement of another model is
  dropped and its job runs again. Only when the model is gone or no longer configured does the
  campaign go on with another.
"""

import asyncio
import logging
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.provider_errors import QUOTA_EXHAUSTED
from adaura.adapters.ai.reviewer import ContentReviewer, Reference, ReviewRequest
from adaura.adapters.assets import stored_files
from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.events import Wakeups
from adaura.adapters.generations import SetWork, load_work
from adaura.adapters.jobs import record_progress
from adaura.adapters.reviews import (
    REVIEW_POLICY,
    REVIEW_TASK,
    ReviewJob,
    close_orphaned_review,
    due_reviews,
    fail_review,
    finish_review,
    finished_review,
    load_review_job,
    notify_set_reviewed,
    queue_due_review,
    retried_failures,
    scoring_model,
    set_reviews,
    skip_review,
    stuck_reviews,
)
from adaura.domain.billing.spend_guard import next_reset
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, should_retry
from adaura.domain.creative.format_rules import Copy
from adaura.domain.creative.generation import ItemKind
from adaura.domain.creative.review import (
    Checks,
    Review,
    ReviewInvalid,
    answer_from,
    assess,
    own_checks,
    read_answer,
)
from adaura.domain.creative.review_queue import (
    REUSED_ORIGINS,
    REVIEW_MESSAGES,
    retry_at,
    review_failure,
)
from adaura.workers.backups import Lineup
from adaura.workers.creative_calls import RETRY_MESSAGE, Calls, Miss, Tag, later
from adaura.workers.runtime import LeaseLost, TaskContext, run_durable

log = logging.getLogger(__name__)

GONE_MESSAGE = "This was removed before it could be reviewed."
DONE_MESSAGE = "The item was reviewed."
SKIPPED_MESSAGE = "The item changed, so this version was not reviewed."
# The most reviewer calls one attempt makes, each perhaps followed by its backups.
CALLS = 2
# Every stored preview is a JPEG, whatever the picture itself is (``image_processing``).
PREVIEW_TYPE = "image/jpeg"
# How many reviews one scheduler pass ends and how many it queues.
RECONCILE_LIMIT = 50


@dataclass(frozen=True)
class Done:
    review: Review
    model: str
    prompt_version: str
    reused_from: UUID | None = None


@dataclass(frozen=True)
class Failed:
    code: str
    # A fixed time to try again (the provider's reset); otherwise ``retry_at`` decides.
    until: datetime | None = None


# How one attempt ends a review: with a judgement, with a reason, or skipped (None).
Outcome = Done | Failed | None


@dataclass(frozen=True)
class Subject:
    """What is reviewed and what it is judged against, read in one transaction."""

    kind: ItemKind
    work: SetWork
    checks: Checks
    copy: Copy | None = None
    overlays: tuple[str, ...] = ()
    treatment: str | None = None
    preview_key: str | None = None
    # The previews of the real photos a picture is compared with, while they still exist.
    product_key: str | None = None
    fitting_key: str | None = None

    def request(self, image: bytes | None, product: bytes | None = None,
                fitting: bytes | None = None) -> ReviewRequest:
        work, brief = self.work, self.work.brief
        return ReviewRequest(
            kind=self.kind, language=work.set.language, objective=work.objective,
            product_name=work.product_name, product_description=work.product_description,
            audience=brief.audience, key_message=brief.key_message,
            tone=self.copy.tone if self.copy and self.copy.tone else brief.tone,
            occasion=brief.occasion.name if brief.occasion else None, brand=work.brand,
            copy=self.copy.to_document() if self.copy else None, image=image,
            image_type=PREVIEW_TYPE, overlays=self.overlays, treatment=self.treatment,
            product_photo=_reference(product), fitting=_reference(fitting))


def _reference(data: bytes | None) -> Reference | None:
    return Reference(data, PREVIEW_TYPE) if data is not None else None


async def _preview_key(conn: AsyncConnection, asset_id: UUID) -> str | None:
    """None for a photo that was removed: the picture is then judged without it."""
    files = await stored_files(conn, asset_id)
    return files.preview_key if files is not None and not files.removed else None


def review_key(review_id: UUID) -> str:
    """The key the calls of one review are metered under."""
    return f"creative.review:{review_id}"


class ReviewRuntime:
    """Process-wide dependencies of the review task, and its reviewers."""

    def __init__(self, calls: Calls, reviewers: Lineup[ContentReviewer],
                 attempt_timeout: float | None = None) -> None:
        self.calls = calls
        self.reviewers = reviewers
        self.attempt_timeout = attempt_timeout or reviewers.attempt_limit(CALLS)

    async def run(self, business_id: UUID, job_id: UUID,
                  wakeups: Wakeups | None = None) -> str:
        """Returns the runtime outcome ('succeeded', 'failed', 'retrying', 'duplicate' …)."""

        async def body(ctx: TaskContext) -> None:
            try:
                await asyncio.wait_for(self._work(ctx), self.attempt_timeout)
            except LeaseLost:
                raise
            except Exception as error:  # noqa: BLE001 -- classified, retried or recorded below
                failure = _failure(error, job_id)
                if should_retry(REVIEW_POLICY, failure.failure, ctx.claim.attempt):
                    raise failure from error
                await self._close(ctx, Failed(failure.code))

        return await run_durable(self.calls.pool, business_id, job_id, REVIEW_TASK,
                                 REVIEW_POLICY, body, wakeups=wakeups)

    # One attempt -------------------------------------------------------------------------

    async def _work(self, ctx: TaskContext) -> None:
        job_id, business_id = ctx.claim.job_id, ctx.business_id
        subject: Subject | None = None
        scorer: str | None = None
        async with ctx.transaction() as conn:
            job = await load_review_job(conn, business_id, job_id)
            outcome: Outcome = None
            if job is not None and job.review.status == "pending" and not job.outdated:
                subject = await self._subject(conn, job)
                scorer = await scoring_model(conn, business_id, job.review.campaign_id)
                outcome = (await self._without_call(conn, job, subject, scorer)
                           if subject is not None else None)
        if job is not None and subject is not None and outcome is None:
            outcome = await self._judge(job, subject, scorer, ctx.claim.attempt)
        await self._close(ctx, outcome)

    async def _subject(self, conn: AsyncConnection, job: ReviewJob) -> Subject | None:
        """None when what the set was made from is gone: there is nothing to judge against."""
        assert job.version is not None and job.item is not None and job.set is not None
        business_id, version, kind = job.business_id, job.version, job.item.kind
        work = await load_work(conn, business_id, job.set)
        if work is None:
            return None
        if kind is ItemKind.COPY:
            copy = Copy.from_document(dict(version.copy or {}))
            known = (work.product_name, work.product_description or "", work.brief.key_message,
                     work.brief.audience, work.brief.rationale, *work.brief.hashtags,
                     work.brief.occasion.name if work.brief.occasion else "",
                     *await _overlay_texts(conn, business_id, job.set.id))
            return Subject(kind, work, own_checks(kind, job.set.language, work.objective,
                                                  copy=copy, known=known), copy=copy)
        files = await stored_files(conn, version.asset_id) if version.asset_id else None
        if files is None or files.removed or files.preview_key is None:
            return None
        return Subject(
            kind, work,
            own_checks(kind, job.set.language, work.objective, overlays=version.overlays,
                       width=version.width, height=version.height),
            overlays=tuple(overlay.text for overlay in version.overlays),
            treatment=job.item.treatment.value if job.item.treatment else None,
            preview_key=files.preview_key,
            product_key=await _preview_key(conn, work.product_asset),
            fitting_key=await _preview_key(conn, work.main_asset) if work.on_model else None)

    async def _without_call(self, conn: AsyncConnection, job: ReviewJob,
                            subject: Subject, scorer: str | None) -> Outcome:
        """How the review ends without a model call, or None when a call is needed."""
        assert job.version is not None
        business_id, version = job.business_id, job.version
        if not (await current_entitlement(conn)).writable:
            return Failed("read_only")
        if version.origin in REUSED_ORIGINS and version.parent_version_id is not None:
            source = await finished_review(conn, business_id, version.parent_version_id)
            if source is not None:
                try:
                    answer = answer_from(source.document(), subject.kind)
                except (ReviewInvalid, KeyError, TypeError):
                    answer = None  # stored under an older rubric: review it afresh
                if answer is not None:
                    return Done(assess(answer, subject.kind, subject.checks),
                                source.model or self.reviewers.first.model,
                                source.prompt_version or "", reused_from=source.id)
        spent_until = self.reviewers.spent_until(scorer)
        if spent_until is not None:
            return Failed("quota_exhausted", spent_until)
        capped = await self.calls.capped(conn, business_id)
        return Failed(capped) if capped is not None else None

    async def _judge(self, job: ReviewJob, subject: Subject, scorer: str | None,
                     attempt: int) -> Outcome:
        """Up to two reviewer calls, with no transaction open. The second is told what was
        wrong with the first answer."""
        review = job.review
        image, product, fitting = [
            await self.calls.download(key, "version_unavailable") if key else None
            for key in (subject.preview_key, subject.product_key, subject.fitting_key)]
        request = subject.request(image, product, fitting)
        tag = Tag(job.business_id, review.job_id, review_key(review.id), attempt)
        for _ in range(CALLS):
            try:
                result = await self.calls.review(self.reviewers, request, tag, scorer)
            except Miss as miss:
                return Failed(miss.code, self.reviewers.spent_until(scorer)
                              if miss.code == QUOTA_EXHAUSTED else None)
            try:
                answer = read_answer(result.answer, subject.kind, request.aspects)
            except ReviewInvalid as invalid:
                request = replace(request, feedback=f"The previous answer was not usable:"
                                                    f" {invalid.reason}. Follow the schema.")
                continue
            return Done(assess(answer, subject.kind, subject.checks), result.model,
                        result.prompt_version)
        return Failed("review_invalid")

    # Ending ------------------------------------------------------------------------------

    async def _close(self, ctx: TaskContext, outcome: Outcome) -> None:
        """End the review and the job in one transaction, under the campaign's and the set's
        lock. A review that an earlier attempt already ended is left as it is."""
        job_id, business_id = ctx.claim.job_id, ctx.business_id
        async with ctx.transaction() as conn:
            job = await load_review_job(conn, business_id, job_id, lock=True)
            if job is None:
                await ctx.fail(conn, GONE_MESSAGE, "gone")
                return
            review = job.review
            status, code = review.status, review.failure_code
            if status == "pending":
                if isinstance(outcome, Failed):
                    status, code = "review_failed", review_failure(outcome.code)
                    now = self.calls.clock()
                    until = outcome.until or retry_at(
                        code, await retried_failures(conn, business_id, review.version_id),
                        now, next_reset(now))
                    await fail_review(conn, review.id, code, until)
                    await record_progress(conn, job_id, "review_failed", outcome=code,
                                          message=REVIEW_MESSAGES[review_failure(code)])
                elif outcome is None or job.outdated:
                    # Judged or not, a version nobody shows any more has no use for a review.
                    status = "skipped"
                    await skip_review(conn, review.id)
                else:
                    scorer = await scoring_model(conn, business_id, review.campaign_id)
                    if (outcome.reused_from is None and outcome.model != scorer
                            and self.reviewers.keeps(scorer)):
                        log.info("review job %s judged by %s, campaign scored by %s", job_id,
                                 outcome.model, scorer)
                        raise later("scorer_changed")
                    status = "reviewed"
                    await finish_review(conn, review.id, outcome.review, model=outcome.model,
                                        prompt_version=outcome.prompt_version,
                                        reused_from=outcome.reused_from)
                    await record_progress(conn, job_id, "review_ready", outcome="reviewed",
                                          message=DONE_MESSAGE)
                if job.set is not None:
                    await notify_set_reviewed(conn, business_id, job.set, await set_reviews(
                        conn, business_id, job.set.id))
            if status == "review_failed":
                assert code is not None
                await ctx.fail(conn, REVIEW_MESSAGES[review_failure(code)], code)
                log.info("review job %s failed: %s", job_id, code)
            else:
                await ctx.succeed(conn, DONE_MESSAGE if status == "reviewed"
                                  else SKIPPED_MESSAGE)


async def _overlay_texts(conn: AsyncConnection, business_id: UUID, set_id: UUID) -> list[str]:
    """The words the member put on the set's pictures: numbers found there are theirs."""
    cursor = await conn.execute(
        "select o ->> 'text' from adaura.creative_items i"
        " join adaura.creative_versions v"
        "   on v.business_id = i.business_id and v.id = i.current_version_id"
        " cross join lateral jsonb_array_elements(v.overlays) o"
        " where i.business_id = %s and i.set_id = %s and i.kind = 'visual'"
        " and i.status = 'ready'", (business_id, set_id))
    return [str(row[0]) for row in await cursor.fetchall() if row[0]]


async def reconcile_reviews(pool: AsyncConnectionPool,
                            clock: Callable[[], datetime] = lambda: datetime.now(UTC),
                            limit: int = RECONCILE_LIMIT) -> dict[str, int]:
    """The scheduler's pass over reviews. It ends a review whose job died for good, and it
    queues a review for every shown version that should have one: a version that never had
    one (a set delivered before reviews existed, a lost job) and a failed one whose
    ``retry_at`` has passed. A review that failed without a ``retry_at`` is left to the
    member. Safe to repeat: every write is conditional, and a version has at most five
    reviews. Nothing here approves anything (FR-122)."""
    counts = {"ended": 0, "queued": 0, "errors": 0}
    for business_id, review_id in await stuck_reviews(pool, limit):
        try:
            counts["ended"] += await close_orphaned_review(pool, business_id, review_id, clock())
        except Exception as error:  # noqa: BLE001 -- one bad row must not stop the sweep
            log.warning("stuck review %s not ended: %s", review_id, type(error).__name__)
            counts["errors"] += 1
    for due in await due_reviews(pool, limit):
        try:
            counts["queued"] += await queue_due_review(pool, due)
        except Exception as error:  # noqa: BLE001
            log.warning("review of version %s not queued: %s", due.version_id,
                        type(error).__name__)
            counts["errors"] += 1
    if any(counts.values()):
        log.info("review reconcile: %s", counts)
    return counts


def _failure(error: BaseException, job_id: UUID) -> JobFailure:
    if isinstance(error, JobFailure):
        return error
    if isinstance(error, TimeoutError):
        # The time limit for one attempt is handled like an outage.
        return JobFailure(FailureClass.TRANSIENT, "timed_out", RETRY_MESSAGE)
    log.error("review job %s raised %s", job_id, type(error).__name__, exc_info=error)
    return JobFailure(FailureClass.TRANSIENT, "unexpected_error", RETRY_MESSAGE)


__all__ = ["RECONCILE_LIMIT", "ReviewRuntime", "reconcile_reviews", "review_key"]
