"""What a member does with reviews, through RLS (FR-073 to FR-076; D44).

* ``PostgresReviewStore.shown`` lists the latest review of every shown version, with exactly
  one marked ``prioritized`` (FR-075).
* ``again`` asks for a new review of a version whose last one failed or was skipped.
* ``reject`` stores a rejection of a recommendation. Accepting one starts a studio action:
  ``PostgresStudioStore.start`` calls ``open_recommendation`` and ``record_decision`` here in
  its own transaction, so the acceptance and the paid action exist together or not at all.

The rows, the queueing and the worker's side are in ``adapters/reviews.py``.

What must stay true:

* Lock order: campaign, then set, then item. ``_shown_item`` takes all three before a review
  is queued or a decision stored, so "the version its item shows" cannot move under either.
* The words of an accepted recommendation come from the stored review, never from the
  request (``recommendation_args``).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import Snapshot, load_snapshot
from adaura.adapters.generations import audit, load_item, load_set, load_version
from adaura.adapters.reviews import (
    DELIVERED,
    REVIEW_COLUMNS,
    REVIEW_WIDTH,
    Decision,
    Queued,
    StoredReview,
    load_review,
    queue_review,
    review_of,
)
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.creative.generation import GenerationRefused, Item, ItemKind, ItemStatus
from adaura.domain.creative.review import prioritized

# Decisions on a recommendation -------------------------------------------------------------------


async def _standing_decision(conn: AsyncConnection, business_id: UUID,
                             review_id: UUID) -> Decision | None:
    cursor = await conn.execute(
        "select decision from adaura.recommendation_decisions"
        " where business_id = %s and review_id = %s and voided_at is null",
        (business_id, review_id))
    row = await cursor.fetchone()
    return row[0] if row else None


async def open_recommendation(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                              review_id: UUID, shown_version_id: UUID | None) -> StoredReview:
    """The finished review a decision is about, checked: it belongs to the campaign, it is of
    the version its item shows now, and nobody has decided on it yet. Call it with the item
    locked, so "shown" cannot change before the decision is stored."""
    review = await load_review(conn, business_id, review_id)
    if review is None or review.campaign_id != campaign_id:
        raise GenerationRefused("not_found")
    if not review.done or review.version_id != shown_version_id:
        raise GenerationRefused("stale_version")
    if await _standing_decision(conn, business_id, review_id) is not None:
        raise GenerationRefused("already_decided")
    return review


async def record_decision(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                          review_id: UUID, decision: Decision,
                          operation_id: UUID | None = None) -> UUID:
    """Store an acceptance (with the action it started) or a rejection. Runs as the member:
    the database checks the role and the review again, and fills in who decided."""
    cursor = await conn.execute(
        "insert into adaura.recommendation_decisions"
        " (business_id, campaign_id, review_id, decision, operation_id)"
        " values (%s, %s, %s, %s, %s) returning id",
        (business_id, campaign_id, review_id, decision, operation_id))
    row = await cursor.fetchone()
    assert row is not None
    return UUID(str(row[0]))


def recommendation_args(review: StoredReview) -> dict[str, Any]:
    """What an accepted recommendation asks the studio to do. The words come from the stored
    review, never from the request, so a client cannot pass its own text as "the reviewer's"."""
    return {"kind": review.recommendation_kind, "text": review.recommendation_text,
            "review_id": review.id}


# API store ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class ReviewEntry:
    """The latest review of one shown version, with where the version belongs."""

    review: StoredReview
    item_id: UUID
    set_id: UUID
    kind: ItemKind
    slot: int
    version_number: int
    # What the member decided about its recommendation, if they have.
    decision: Decision | None
    # Shown first among the reviews listed together (FR-075).
    prioritized: bool = False


@dataclass(frozen=True)
class ReviewList:
    entries: tuple[ReviewEntry, ...]
    # Shown versions that should have a review and have none yet (the sweep queues them).
    unreviewed: int


_SHOWN = (
    f"select {REVIEW_COLUMNS}, i.id, i.set_id, i.kind, i.slot, v.number, d.decision"  # noqa: S608 -- constants only
    " from adaura.creative_items i"
    " join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id"
    " join adaura.creative_versions v"
    "   on v.business_id = i.business_id and v.id = i.current_version_id"
    " left join lateral (select x.* from adaura.content_reviews x"
    "   where x.business_id = i.business_id and x.version_id = i.current_version_id"
    "   order by x.number desc limit 1) r on true"
    " left join adaura.recommendation_decisions d on d.business_id = r.business_id"
    "   and d.review_id = r.id and d.voided_at is null"
    " where i.business_id = %s and s.campaign_id = %s and i.status = 'ready'"
    " and s.status = any(%s) and s.input_fingerprint = %s"
    " order by s.created_at desc, i.kind desc, i.slot")


def _entries(rows: Sequence[Sequence[Any]]) -> tuple[ReviewEntry, ...]:
    found = [ReviewEntry(review_of(row), row[REVIEW_WIDTH], row[REVIEW_WIDTH + 1],
                         ItemKind(row[REVIEW_WIDTH + 2]), int(row[REVIEW_WIDTH + 3]),
                         int(row[REVIEW_WIDTH + 4]), row[REVIEW_WIDTH + 5])
             for row in rows if row[0] is not None]
    first = prioritized([(entry.review.id, entry.kind, entry.slot, entry.review.score)
                         for entry in found if entry.review.score is not None])
    return tuple(ReviewEntry(entry.review, entry.item_id, entry.set_id, entry.kind, entry.slot,
                             entry.version_number, entry.decision, entry.review.id == first)
                 for entry in found)


class ReviewStore(Protocol):
    async def shown(self, member: Member, campaign_id: UUID) -> ReviewList | None: ...

    async def again(self, member: Member, campaign_id: UUID, version_id: UUID) -> Queued: ...

    async def reject(self, member: Member, campaign_id: UUID, review_id: UUID) -> UUID: ...


class PostgresReviewStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def shown(self, member: Member, campaign_id: UUID) -> ReviewList | None:
        """The latest review of every version shown by a current, delivered set, with exactly
        one marked ``prioritized``. Readable by every member, in any campaign state."""
        async with tenant_read(self._pool, member) as conn:
            snapshot = await load_snapshot(conn, member.business_id, campaign_id)
            if snapshot is None:
                return None
            cursor = await conn.execute(
                _SHOWN, (member.business_id, campaign_id, list(DELIVERED),
                         snapshot.state.fingerprint))
            rows = await cursor.fetchall()
        return ReviewList(_entries(rows), sum(1 for row in rows if row[0] is None))

    async def _shown_item(self, conn: AsyncConnection, member: Member, campaign_id: UUID,
                          version_id: UUID) -> tuple[Snapshot, Item]:
        """The campaign locked, then the set, then the item that shows ``version_id``, with
        the checks every change to a review shares."""
        snapshot = await load_snapshot(conn, member.business_id, campaign_id, lock=True)
        version = (await load_version(conn, member.business_id, version_id)
                   if snapshot is not None else None)
        loaded = (await load_item(conn, member.business_id, version.item_id)
                  if version is not None else None)
        found = (await load_set(conn, member.business_id, loaded[1], lock=True)
                 if loaded is not None else None)
        if snapshot is None or found is None or found.campaign_id != campaign_id:
            raise GenerationRefused("not_found")
        assert loaded is not None
        locked = await load_item(conn, member.business_id, loaded[0].id, lock=True)
        assert locked is not None
        item = locked[0]
        if not snapshot.state.editable:
            raise GenerationRefused("content_locked")
        if (found.status.value not in DELIVERED
                or found.input_fingerprint != snapshot.state.fingerprint):
            raise GenerationRefused("set_stale")
        if item.status is not ItemStatus.READY or item.current_version_id != version_id:
            raise GenerationRefused("stale_version")
        return snapshot, item

    async def again(self, member: Member, campaign_id: UUID, version_id: UUID) -> Queued:
        """A member asks for a new review of a shown version whose last one failed or was
        skipped. Free for the member; limited to five reviews per version."""
        async with tenant_transaction(self._pool, member) as conn:
            await self._shown_item(conn, member, campaign_id, version_id)
            queued = await queue_review(conn, member.business_id, campaign_id, version_id,
                                        member.user_id)
            if isinstance(queued, str):
                raise GenerationRefused(queued)  # type: ignore[arg-type]
            await audit(conn, member, "content.review_requested", campaign_id,
                        {"version_id": str(version_id), "review_id": str(queued.review_id),
                         "job_id": str(queued.job_id)})
        return queued

    async def reject(self, member: Member, campaign_id: UUID, review_id: UUID) -> UUID:
        """Reject a recommendation: a decision row and nothing else. The content is untouched."""
        async with tenant_transaction(self._pool, member) as conn:
            review = await load_review(conn, member.business_id, review_id)
            if review is None or review.campaign_id != campaign_id:
                raise GenerationRefused("not_found")
            _, item = await self._shown_item(conn, member, campaign_id, review.version_id)
            await open_recommendation(conn, member.business_id, campaign_id, review_id,
                                      item.current_version_id)
            decision_id = await record_decision(conn, member.business_id, campaign_id,
                                                review_id, "rejected")
            await audit(conn, member, "content.recommendation_rejected", campaign_id,
                        {"review_id": str(review_id), "version_id": str(review.version_id)})
        return decision_id


__all__ = [
    "PostgresReviewStore", "ReviewEntry", "ReviewList", "ReviewStore", "open_recommendation",
    "recommendation_args", "record_decision",
]
