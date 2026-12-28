"""Content reviews and the decisions on their recommendations, through RLS (FR-069 to FR-076;
D44).

Every shown version of an ad item gets a review. This module is the one place a review is
queued, read, ended and decided on.

* ``queue_review`` and ``queue_missing_reviews`` are the only code that queues a review. Set
  delivery, a finished studio action, a selection and the scheduler's sweep all call them,
  so the rules of "which version gets a review" live in one query (``_UNREVIEWED``) and in
  ``domain.creative.review.queue_block``.
* The worker (``workers/review.py``) ends a pending review once: ``finish_review``,
  ``fail_review`` or ``skip_review``. The database refuses a second ending and refuses any
  ending by a member.
* What a member does with reviews (list them, ask again, decide on a recommendation) is in
  ``adapters/review_store.py``.

What must stay true:

* Lock order: campaign, then set, then item. Every function that queues a review is called
  with the campaign row locked, which is also what makes "one review in force per version"
  race-free without catching a unique violation.
* A finished review never changes. That is what lets a G2 approval name it.
* A score is advice. Nothing here reads a score to allow or refuse anything (LI-5).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal, NamedTuple
from uuid import UUID, uuid4

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import Snapshot, load_snapshot
from adaura.adapters.generations import (
    GenerationSet,
    Version,
    load_item,
    load_set,
    load_version,
)
from adaura.adapters.jobs import enqueue_job
from adaura.adapters.tenancy import business_transaction
from adaura.domain.billing.spend_guard import next_reset
from adaura.domain.campaigns.jobs import QueuePool, RetryPolicy
from adaura.domain.creative.generation import Item, ItemStatus, SetStatus
from adaura.domain.creative.review import (
    Review,
)
from adaura.domain.creative.review_queue import (
    queue_block,
    retry_at,
    review_failure,
)

REVIEW_KIND = "creative.review"
REVIEW_TASK = "adaura.creative.review"
REVIEW_DESCRIPTION = "Review an ad item"
# A rate limit or an outage is retried with backoff inside the job; what is left after three
# attempts is stored on the review with the time the scheduler may try again.
REVIEW_POLICY = RetryPolicy(max_attempts=3)
NOTICE_KIND = "content_reviewed"
DELIVERED = (SetStatus.COMPLETE.value, SetStatus.PARTIAL.value)

ReviewStatus = Literal["pending", "reviewed", "review_failed", "skipped"]
Decision = Literal["accepted", "rejected"]

# Every column of a review, under the alias ``r``; ``review_of`` reads a row that starts
# with them, and ``REVIEW_WIDTH`` is where a joined query's own columns begin.
REVIEW_COLUMNS = ("r.id, r.campaign_id, r.version_id, r.number, r.status, r.job_id,"
                  " r.requested_by,"
            " r.reused_from, r.score, r.explanation, r.recommendation_kind,"
            " r.recommendation_text, r.criteria, r.brand_findings, r.channel_findings,"
            " r.policy_flags, r.policy_checklist, r.plan_version_id, r.brand_version, r.model,"
            " r.prompt_version, r.failure_code, r.retry_at, r.created_at, r.finished_at")
_REVIEW = f"select {REVIEW_COLUMNS} from adaura.content_reviews r"  # noqa: S608 -- constants only
REVIEW_WIDTH = 25


@dataclass(frozen=True)
class StoredReview:
    id: UUID
    campaign_id: UUID
    version_id: UUID
    number: int
    status: ReviewStatus
    job_id: UUID
    requested_by: UUID | None
    reused_from: UUID | None
    score: int | None
    explanation: str | None
    recommendation_kind: str | None
    recommendation_text: str | None
    criteria: dict[str, Any] | None
    brand_findings: dict[str, Any] | None
    channel_findings: dict[str, Any] | None
    policy_flags: tuple[dict[str, Any], ...]
    policy_checklist: str | None
    plan_version_id: UUID
    brand_version: int
    model: str | None
    prompt_version: str | None
    failure_code: str | None
    retry_at: datetime | None
    created_at: datetime
    finished_at: datetime | None

    @property
    def done(self) -> bool:
        return self.status == "reviewed"

    def document(self) -> dict[str, Any]:
        """The stored judgement as ``domain.creative.review.answer_from`` reads it."""
        assert self.done
        return {"criteria": self.criteria, "brand_findings": self.brand_findings,
                "channel_findings": self.channel_findings, "explanation": self.explanation,
                "policy_flags": list(self.policy_flags)}


def review_of(row: Sequence[Any]) -> StoredReview:
    return StoredReview(
        id=row[0], campaign_id=row[1], version_id=row[2], number=int(row[3]), status=row[4],
        job_id=row[5], requested_by=row[6], reused_from=row[7],
        score=int(row[8]) if row[8] is not None else None, explanation=row[9],
        recommendation_kind=row[10], recommendation_text=row[11],
        criteria=dict(row[12]) if row[12] is not None else None,
        brand_findings=dict(row[13]) if row[13] is not None else None,
        channel_findings=dict(row[14]) if row[14] is not None else None,
        policy_flags=tuple(dict(flag) for flag in (row[15] or ())), policy_checklist=row[16],
        plan_version_id=row[17], brand_version=int(row[18]), model=row[19],
        prompt_version=row[20], failure_code=row[21], retry_at=row[22], created_at=row[23],
        finished_at=row[24])


# Shared reads ---------------------------------------------------------------------------------


async def load_review(conn: AsyncConnection, business_id: UUID,
                      review_id: UUID) -> StoredReview | None:
    cursor = await conn.execute(f"{_REVIEW} where r.business_id = %s and r.id = %s",  # noqa: S608 -- constant query, values bound
                                (business_id, review_id))
    row = await cursor.fetchone()
    return review_of(row) if row else None


async def latest_reviews(conn: AsyncConnection, business_id: UUID,
                         version_ids: Sequence[UUID]) -> dict[UUID, StoredReview]:
    """The newest review of each version, in one read. A version without one is left out."""
    if not version_ids:
        return {}
    cursor = await conn.execute(
        f"select distinct on (r.version_id) {REVIEW_COLUMNS} from adaura.content_reviews r"  # noqa: S608 -- constants only
        " where r.business_id = %s and r.version_id = any(%s)"
        " order by r.version_id, r.number desc",
        (business_id, list(version_ids)))
    return {row[2]: review_of(row) for row in await cursor.fetchall()}


async def finished_review(conn: AsyncConnection, business_id: UUID,
                          version_id: UUID) -> StoredReview | None:
    """The review in force for a version: at most one is ``reviewed``."""
    cursor = await conn.execute(
        f"{_REVIEW} where r.business_id = %s and r.version_id = %s"  # noqa: S608 -- constant query, values bound
        " and r.status = 'reviewed'",
        (business_id, version_id))
    row = await cursor.fetchone()
    return review_of(row) if row else None


async def scoring_model(conn: AsyncConnection, business_id: UUID,
                        campaign_id: UUID) -> str | None:
    """The model that scores a campaign: the one that judged its last finished review. Its
    scores are compared with each other, so they should come from one model (D58)."""
    cursor = await conn.execute(
        "select model from adaura.content_reviews where business_id = %s and campaign_id = %s"
        " and status = 'reviewed' and reused_from is null and model is not null"
        " order by finished_at desc limit 1", (business_id, campaign_id))
    row = await cursor.fetchone()
    return str(row[0]) if row else None


async def retried_failures(conn: AsyncConnection, business_id: UUID, version_id: UUID) -> int:
    """How many reviews of a version already failed with a time to try again. It is what makes
    the wait climb: 15 minutes, 1 hour, then the provider's reset time."""
    cursor = await conn.execute(
        "select count(*) from adaura.content_reviews where business_id = %s"
        " and version_id = %s and status = 'review_failed' and retry_at is not null",
        (business_id, version_id))
    row = await cursor.fetchone()
    return int(row[0]) if row else 0


# Queueing: the one way a review starts -----------------------------------------------------------


@dataclass(frozen=True)
class Queued:
    review_id: UUID
    job_id: UUID


async def _enqueue(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                   version_id: UUID, created_by: UUID | None) -> Queued:
    """The job, its outbox row and the pending review, in the caller's transaction. The
    database numbers the review and records the plan and brand version it is judged against."""
    review_id = uuid4()
    job_id = await enqueue_job(
        conn, business_id=business_id, kind=REVIEW_KIND, subject_id=version_id,
        pool=QueuePool.BATCH, task_name=REVIEW_TASK, description=REVIEW_DESCRIPTION,
        created_by=created_by, payload={"review_id": str(review_id)}, policy=REVIEW_POLICY)
    await conn.execute(
        "insert into adaura.content_reviews (id, business_id, campaign_id, version_id, job_id)"
        " values (%s, %s, %s, %s, %s)",
        (review_id, business_id, campaign_id, version_id, job_id))
    return Queued(review_id, job_id)


async def queue_review(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                       version_id: UUID, created_by: UUID | None = None) -> Queued | str:
    """Queue the next review of one version, or say why not (``review_in_progress``,
    ``already_reviewed``, ``too_many_reviews``). Call it with the campaign row locked."""
    cursor = await conn.execute(
        "select status, number from adaura.content_reviews where business_id = %s"
        " and version_id = %s order by number desc limit 1", (business_id, version_id))
    last = await cursor.fetchone()
    block = queue_block(last[0] if last else None, int(last[1]) if last else 0)
    if block is not None:
        return block
    return await _enqueue(conn, business_id, campaign_id, version_id, created_by)


# Shown versions that have never had a review and should have one: the item is ready, its set
# is delivered, and the set can be reviewed (a visual and a text) or the item is selected. A
# visual of a visuals-only set is not reviewed until it is selected, so AdAura does not pay
# for reviews of content nobody can approve yet. adaura.reviews_to_queue() asks the same
# across businesses and adds the failed reviews that are due; change both together.
_UNREVIEWED = (
    "select i.current_version_id from adaura.creative_items i"
    " join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id"
    " where i.business_id = %s and s.campaign_id = %s"
    " and (%s::uuid is null or s.id = %s) and (%s::uuid[] is null or i.id = any(%s))"
    " and i.status = 'ready' and s.status = any(%s)"
    " and not exists (select 1 from adaura.content_reviews r"
    "   where r.business_id = i.business_id and r.version_id = i.current_version_id)"
    " and ((exists (select 1 from adaura.creative_items v where v.business_id = s.business_id"
    "         and v.set_id = s.id and v.kind = 'visual' and v.status = 'ready')"
    "       and exists (select 1 from adaura.creative_items t"
    "         where t.business_id = s.business_id and t.set_id = s.id and t.kind = 'copy'"
    "         and t.status = 'ready'))"
    "   or exists (select 1 from adaura.content_selections x"
    "     where x.business_id = i.business_id and i.id in (x.visual_item_id, x.copy_item_id)))"
    " order by i.kind desc, i.slot")


async def queue_missing_reviews(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                                *, set_id: UUID | None = None,
                                item_ids: Sequence[UUID] | None = None,
                                created_by: UUID | None = None) -> list[Queued]:
    """Queue a first review for every shown version that should have one and has none,
    narrowed to one set or to some items. Call it with the campaign row locked, after the
    change that made a review due (a set closed, a version shown, an item selected)."""
    items = list(item_ids) if item_ids is not None else None
    cursor = await conn.execute(
        _UNREVIEWED, (business_id, campaign_id, set_id, set_id, items, items, list(DELIVERED)))
    return [await _enqueue(conn, business_id, campaign_id, row[0], created_by)
            for row in await cursor.fetchall()]


# Worker side: inside business_transaction, with no acting user. --------------------------------


@dataclass(frozen=True)
class ReviewJob:
    """Everything one attempt at a review is judged against, read in one go."""

    business_id: UUID
    review: StoredReview
    snapshot: Snapshot | None
    version: Version | None
    item: Item | None
    set: GenerationSet | None
    # The business was removed after the review was queued.
    removed: bool = False

    @property
    def outdated(self) -> bool:
        """The version is no longer what its item shows, its set is no longer current, or
        the business is gone: nobody can select or approve it, so no model call is spent on
        it. (``adaura.reviews_to_queue`` leaves a removed business out for the same reason.)"""
        if (self.removed or self.snapshot is None or self.version is None or self.item is None
                or self.set is None):
            return True
        return (self.item.status is not ItemStatus.READY
                or self.item.current_version_id != self.version.id
                or self.set.status.value not in DELIVERED
                or self.set.input_fingerprint != self.snapshot.state.fingerprint
                or not self.snapshot.state.editable)


async def load_review_job(conn: AsyncConnection, business_id: UUID, job_id: UUID, *,
                          lock: bool = False) -> ReviewJob | None:
    """The review a job runs, with its campaign, set, item and version. ``lock`` takes the
    campaign and the set in the allowed order, for the transaction that ends the review."""
    cursor = await conn.execute(f"{_REVIEW} where r.business_id = %s and r.job_id = %s",  # noqa: S608 -- constant query, values bound
                                (business_id, job_id))
    row = await cursor.fetchone()
    if row is None:
        return None
    review = review_of(row)
    snapshot = await load_snapshot(conn, business_id, review.campaign_id, lock=lock)
    version = await load_version(conn, business_id, review.version_id)
    loaded = await load_item(conn, business_id, version.item_id) if version else None
    found = await load_set(conn, business_id, loaded[1], lock=lock) if loaded else None
    if lock:
        # Read both again now that nothing can change them under us.
        loaded = await load_item(conn, business_id, loaded[0].id) if loaded else None
        fresh = await load_review(conn, business_id, review.id)
        assert fresh is not None
        review = fresh
    cursor = await conn.execute(
        "select deleted_at is not null from adaura.businesses where id = %s", (business_id,))
    business = await cursor.fetchone()
    return ReviewJob(business_id, review, snapshot, version, loaded[0] if loaded else None,
                     found, removed=business is None or bool(business[0]))


async def _end(conn: AsyncConnection, review_id: UUID, assignments: str,
               values: Sequence[Any]) -> bool:
    """End a pending review. False when it was already ended (a rerun after a crash)."""
    cursor = await conn.execute(
        f"update adaura.content_reviews set {assignments}"  # noqa: S608 -- constant text, values bound
        " where id = %s and status = 'pending' returning id", (*values, review_id))
    return await cursor.fetchone() is not None


async def finish_review(conn: AsyncConnection, review_id: UUID, review: Review, *, model: str,
                        prompt_version: str, reused_from: UUID | None = None) -> bool:
    return await _end(
        conn, review_id,
        "status = 'reviewed', score = %s, explanation = %s, recommendation_kind = %s,"
        " recommendation_text = %s, criteria = %s, brand_findings = %s, channel_findings = %s,"
        " policy_flags = %s, policy_checklist = %s, model = %s, prompt_version = %s,"
        " reused_from = %s",
        (review.score, review.explanation, review.recommendation_kind,
         review.recommendation_text, Jsonb(review.criteria), Jsonb(review.brand_findings),
         Jsonb(review.channel_findings),
         Jsonb([flag.to_payload() for flag in review.policy_flags]), review.policy_checklist,
         model, prompt_version, reused_from))


async def fail_review(conn: AsyncConnection, review_id: UUID, code: str,
                      retry_at: datetime | None) -> bool:
    """``retry_at`` is when the scheduler may queue the next review; None leaves it to a
    member (a bad answer, a paused platform, a switched-off provider)."""
    return await _end(conn, review_id,
                      "status = 'review_failed', failure_code = %s, retry_at = %s",
                      (code, retry_at))


async def skip_review(conn: AsyncConnection, review_id: UUID) -> bool:
    return await _end(conn, review_id, "status = 'skipped'", ())


@dataclass(frozen=True)
class SetReviews:
    """How the reviews of what a set shows now stand."""

    pending: int
    reviewed: int
    failed: int


async def set_reviews(conn: AsyncConnection, business_id: UUID, set_id: UUID) -> SetReviews:
    cursor = await conn.execute(
        "select count(*) filter (where last.status = 'pending'),"
        " count(*) filter (where last.status = 'reviewed'),"
        " count(*) filter (where last.status = 'review_failed')"
        " from adaura.creative_items i"
        " join lateral (select r.status from adaura.content_reviews r"
        "   where r.business_id = i.business_id and r.version_id = i.current_version_id"
        "   order by r.number desc limit 1) last on true"
        " where i.business_id = %s and i.set_id = %s and i.status = 'ready'",
        (business_id, set_id))
    row = await cursor.fetchone()
    assert row is not None
    return SetReviews(int(row[0]), int(row[1]), int(row[2]))


async def notify_set_reviewed(conn: AsyncConnection, business_id: UUID, found: GenerationSet,
                              counts: SetReviews) -> bool:
    """One notice to the member who asked for the set, when its last review ends (FR-126).
    Call it with the set row locked: two reviews ending together then write one notice. The
    notice carries the set's job, which is how "already told" is known; a later review of an
    edited item ends silently, and its progress event is what the screen follows."""
    if counts.pending or not counts.reviewed + counts.failed:
        return False
    body = (f"{counts.reviewed} reviewed."
            if not counts.failed else
            f"{counts.reviewed} reviewed, {counts.failed} could not be reviewed.")
    cursor = await conn.execute(
        "insert into adaura.notifications"
        " (business_id, recipient_user_id, kind, title, body, job_id)"
        " select %s, %s, %s, %s, %s, %s where not exists ("
        "   select 1 from adaura.notifications n where n.business_id = %s and n.kind = %s"
        "   and n.job_id = %s) returning id",
        (business_id, found.requested_by, NOTICE_KIND, "Your ad content was reviewed", body,
         found.job_id, business_id, NOTICE_KIND, found.job_id))
    return await cursor.fetchone() is not None


# What the scheduler does, across businesses -------------------------------------------------------


class Due(NamedTuple):
    business_id: UUID
    campaign_id: UUID
    version_id: UUID


async def stuck_reviews(pool: AsyncConnectionPool, limit: int) -> list[tuple[UUID, UUID]]:
    """Pending reviews whose job failed for good, as ``(business, review)``."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute(
            "select business_id, review_id from adaura.stuck_reviews(%s)", (limit,))
        return [(row[0], row[1]) for row in await cursor.fetchall()]


async def due_reviews(pool: AsyncConnectionPool, limit: int) -> list[Due]:
    """Shown versions that should have a review queued now: never reviewed, or failed with a
    ``retry_at`` that has passed."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute(
            "select business_id, campaign_id, version_id from adaura.reviews_to_queue(%s)",
            (limit,))
        return [Due(row[0], row[1], row[2]) for row in await cursor.fetchall()]


async def close_orphaned_review(pool: AsyncConnectionPool, business_id: UUID, review_id: UUID,
                                now: datetime) -> bool:
    """A review still pending although its job failed for good: end it as failed, with the
    time to try again that its job's last error allows, so G2 never waits on a dead job."""
    async with business_transaction(pool, business_id) as conn:
        review = await load_review(conn, business_id, review_id)
        job = (await load_review_job(conn, business_id, review.job_id, lock=True)
               if review is not None else None)
        if job is None or job.review.status != "pending":
            return False
        cursor = await conn.execute(
            "select status::text, last_error_code from adaura.jobs where business_id = %s"
            " and id = %s", (business_id, job.review.job_id))
        row = await cursor.fetchone()
        if row is None or row[0] != "failed":
            return False  # a job that is queued, running or retrying is never touched
        code = review_failure(row[1] or "attempts_exhausted")
        until = retry_at(code, await retried_failures(conn, business_id, job.review.version_id),
                         now, next_reset(now))
        ended = await fail_review(conn, review_id, code, until)
        if ended and job.set is not None:
            await notify_set_reviewed(conn, business_id, job.set,
                                      await set_reviews(conn, business_id, job.set.id))
        return ended


async def queue_due_review(pool: AsyncConnectionPool, due: Due) -> bool:
    """Queue one review the sweep found, under the campaign's lock like every other queueing.
    False when a review was queued in the meantime or the campaign is gone."""
    async with business_transaction(pool, due.business_id) as conn:
        if await load_snapshot(conn, due.business_id, due.campaign_id, lock=True) is None:
            return False
        return isinstance(await queue_review(conn, due.business_id, due.campaign_id,
                                             due.version_id), Queued)


__all__ = [
    "DELIVERED", "NOTICE_KIND", "REVIEW_DESCRIPTION", "REVIEW_KIND", "REVIEW_POLICY",
    "REVIEW_TASK", "Decision", "Due", "Queued", "ReviewJob", "ReviewStatus", "SetReviews",
    "StoredReview", "close_orphaned_review", "due_reviews", "fail_review", "finish_review",
    "finished_review", "latest_reviews", "load_review", "load_review_job",
    "notify_set_reviewed", "queue_due_review", "queue_missing_reviews", "queue_review",
    "retried_failures", "REVIEW_COLUMNS", "REVIEW_WIDTH", "review_of", "scoring_model",
    "set_reviews", "skip_review",
    "stuck_reviews",
]
