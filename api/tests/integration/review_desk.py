"""The harness of the review, selection and G2 cloud tests (P3.4 push 2).

``Desk`` is the delivered set of ``Studio`` with its reviews, the selection and the G2
decision on top, as the real runtime roles. ``Desk.sound`` is the check every scenario
repeats after each step: the two invariants of ``domain/creative/selection.py`` (a standing
G2 names what is selected now; a campaign is at ``content_approved`` only while a G2 stands)
and the database's fingerprint against the Python one. If the SQL recipe and the Python
recipe ever drift apart, ``sound`` is what fails.
"""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.image import (
    FixtureImageModel,
    ImageModelError,
    ImageRequest,
    ImageResult,
)
from adaura.adapters.ai.reviewer import FixtureReviewer, ReviewerError
from adaura.adapters.generations import GenerationRefused
from adaura.adapters.review_store import PostgresReviewStore, ReviewList
from adaura.adapters.reviews import REVIEW_POLICY, StoredReview
from adaura.adapters.selections import (
    Decided,
    PostgresSelectionStore,
    SelectionState,
)
from adaura.adapters.storage import SupabaseStorage
from adaura.adapters.tenancy import Member, business_transaction
from adaura.domain.campaigns.jobs import FailureClass
from adaura.domain.creative.generation import (
    ItemKind,
)
from adaura.domain.creative.selection import SelectionRefused
from adaura.workers.backups import Availability, Lineup
from adaura.workers.review import ReviewRuntime
from tests.integration.test_generation_cloud import (
    shared_calls,
)
from tests.integration.test_studio_cloud import Studio

VISUAL, TEXT = ItemKind.VISUAL, ItemKind.COPY
BUSY = ReviewerError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
DOWN = ReviewerError(FailureClass.TRANSIENT, "model_unavailable", "down")
USED_UP = ReviewerError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "daily")
STANDING = "a.gate = 'g2' and a.decision = 'approved' and a.superseded_at is null"
# The two invariants: a standing G2 names what is selected now, and a campaign is at
# content_approved only while a G2 stands. Both counts must be zero after every step.
INVARIANTS = (
    "select (select count(*) from adaura.approvals a where " + STANDING +  # noqa: S608 -- constants only
    " and a.fingerprint is distinct from"
    " adaura.selection_fingerprint(a.business_id, a.campaign_id)),"
    " (select count(*) from adaura.campaigns c where c.stage = 'content_approved'"
    " and not exists (select 1 from adaura.approvals a where a.business_id = c.business_id"
    " and a.campaign_id = c.id and " + STANDING + "))")


class Refusing(FixtureImageModel):
    """Refuses the pictures with these seeds, or every picture when given none."""

    def __init__(self, seeds: set[int] | None = None) -> None:
        super().__init__()
        self.seeds = seeds

    async def generate(self, request: ImageRequest) -> ImageResult:
        if self.seeds is None or request.seed in self.seeds:
            raise ImageModelError(FailureClass.INVALID_INPUT, "model_refused", "no")
        return await super().generate(request)


class Desk(Studio):
    """The delivered set of ``Studio`` with what P3.4 adds on top: its reviews, the selection
    and the G2 decision."""

    def __init__(self, api: AsyncConnectionPool, wk: AsyncConnectionPool,
                 storage: SupabaseStorage, owner: Member) -> None:
        super().__init__(api, wk, storage, owner)
        self.reviews, self.selections = PostgresReviewStore(api), PostgresSelectionStore(api)
        self.reviewer = FixtureReviewer()
        self.judge = self.judge_with(self.reviewer)

    def judge_with(self, reviewer: FixtureReviewer,
                   clock: Callable[[], datetime] | None = None,
                   backup: FixtureReviewer | None = None) -> ReviewRuntime:
        """One review worker process. ``clock`` puts it in the past, so the retry time it
        stores has already passed."""
        clock = clock or (lambda: datetime.now(UTC))
        calls = shared_calls(self.wk, self.storage)
        calls.clock = clock
        return ReviewRuntime(calls, Lineup(
            reviewer, *((backup,) if backup else ()), availability=Availability(clock)))

    async def rows(self, statement: str, *values: object) -> list[tuple[Any, ...]]:
        async with business_transaction(self.wk, self.business) as conn:
            return list(await (await conn.execute(statement, values)).fetchall())

    async def listed(self, member: Member | None = None) -> ReviewList:
        found = await self.reviews.shown(member or self.owner, self.campaign)
        assert found is not None
        return found

    async def review_of(self, kind: ItemKind, slot: int) -> StoredReview:
        """The latest review of the version the item shows."""
        item, _ = await self.shown(kind, slot)
        return next(e.review for e in (await self.listed()).entries if e.item_id == item.id)

    async def judge_all(self, judge: ReviewRuntime | None = None) -> list[StoredReview]:
        """Run the job of every waiting review, as the batch worker would."""
        waiting = [e.review for e in (await self.listed()).entries
                   if e.review.status == "pending"]
        for review in waiting:
            assert await (judge or self.judge).run(self.business, review.job_id) == "succeeded"
        after = {e.review.id: e.review for e in (await self.listed()).entries}
        return [after[review.id] for review in waiting]

    async def judge_together(self, judge: ReviewRuntime) -> None:
        """Run every waiting review at the same time, and again until all have ended."""
        for _ in range(REVIEW_POLICY.max_attempts):
            jobs = [e.review.job_id for e in (await self.listed()).entries
                    if e.review.status == "pending"]
            await asyncio.gather(*(judge.run(self.business, job) for job in jobs))

    async def review_calls(self) -> int:
        return int((await self.rows(
            "select count(*) from adaura.ai_usage where capability = 'review'"))[0][0])

    async def state(self, member: Member | None = None) -> SelectionState:
        found = await self.selections.get(member or self.owner, self.campaign)
        assert found is not None
        return found

    async def select(self, member: Member, visual: int | None, text: int | None) -> Any:
        """Select what the items at these slots show, on the revision that stands now."""
        chosen = [(await self.shown(kind, slot))[1].id if slot else None
                  for kind, slot in ((VISUAL, visual), (TEXT, text))]
        return await self.selections.put(member, self.campaign, chosen[0], chosen[1],
                                         (await self.state()).choice.revision)

    async def decide(self, member: Member, decision: Any = "approved",
                     feedback: str | None = None) -> Decided:
        """Decide on exactly what the member sees now."""
        seen = await self.state(member)
        assert seen.fingerprint is not None
        return await self.selections.decide(member, self.campaign, seen.choice.revision,
                                            seen.fingerprint, decision, feedback)

    async def withdrawals(self) -> list[str]:
        """Why approvals were withdrawn, oldest first, from the audit log."""
        return [row[0] for row in await self.rows(
            "select details->>'reason' from adaura.audit_log"
            " where action = 'content.approval_withdrawn' and target_id = %s"
            " order by occurred_at", str(self.campaign))]

    async def sound(self) -> SelectionState:
        """The two invariants, and the database's fingerprint against the Python one."""
        found = await self.rows(INVARIANTS)
        assert found == [(0, 0)], found
        state = await self.state()
        sql = await self.rows("select adaura.selection_fingerprint(%s, %s)", self.business,
                              self.campaign)
        assert (sql[0][0] if sql else None) == state.fingerprint
        return state

    async def reviewed_pair(self) -> SelectionState:
        """Everything waiting reviewed, and the first visual and the first text selected."""
        await self.judge_all()
        await self.select(self.owner, 1, 1)
        state = await self.sound()
        assert state.ready_for_approval, state.blockers
        return state


async def refused(call: Awaitable[Any]) -> str:
    """The code a store refused the call with."""
    with pytest.raises((SelectionRefused, GenerationRefused)) as caught:
        await call
    error = caught.value
    assert isinstance(error, (SelectionRefused, GenerationRefused))
    return str(error.code)
