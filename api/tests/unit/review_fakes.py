"""In-memory review and selection stores for route tests, on the sets, items and versions of
a ``FakeGenerations``. They run the real rules (``queue_block``, ``prioritized``,
``choice_problem``, ``blockers``, ``selection_fingerprint``, ``Selection``) in the order the
Postgres stores do, so the routes are tested against real refusals.

``FakeSelections.sync`` stands in for the database triggers: a selection follows its item, a
side in a set that is no longer current is cleared, and either withdraws a standing approval.
``FakeReviews.finish`` and ``fail`` end a review as its worker would.
"""

from collections.abc import Callable
from dataclasses import replace
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from adaura.adapters.content_state import Mark
from adaura.adapters.generations import Version
from adaura.adapters.planning import Approval
from adaura.adapters.quotes import PaidGate
from adaura.adapters.review_store import ReviewEntry, ReviewList, recommendation_args
from adaura.adapters.reviews import DELIVERED, Queued, StoredReview
from adaura.adapters.selections import Decided, Selected, SelectionState
from adaura.adapters.studio import Started
from adaura.adapters.tenancy import Member
from adaura.domain.creative.generation import (
    STAGE_GENERATING,
    STAGE_REVIEW,
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    SetStatus,
)
from adaura.domain.creative.review import (
    POLICY_CHECKLIST,
    prioritized,
)
from adaura.domain.creative.review_queue import (
    queue_block,
)
from adaura.domain.creative.selection import (
    STAGE_APPROVED,
    GateFacts,
    Selection,
    SelectionRefused,
    Side,
    blockers,
    choice_problem,
    decision_refusal,
    selection_fingerprint,
)
from adaura.domain.creative.studio import Action, Work
from tests.unit.creative_fakes import NOW
from tests.unit.generation_fakes import FakeGenerations
from tests.unit.studio_fakes import FakeStudio

# What a fixture review recommends for each kind of item.
RECOMMENDS = {ItemKind.VISUAL: ("instruct", "Make the garment larger in the frame."),
              ItemKind.COPY: ("rewrite", "Lead with the fabric, then the offer.")}
Located = tuple[UUID, Item, Version]


class FakeReviews:
    def __init__(self, generations: FakeGenerations) -> None:
        self.g = generations
        self.rows: list[StoredReview] = []
        # The standing decision on a review's recommendation, with the action it started.
        self.decided: dict[UUID, tuple[str, UUID | None]] = {}

    # Lookups ---------------------------------------------------------------------------

    def by_id(self, review_id: UUID) -> StoredReview | None:
        return next((row for row in self.rows if row.id == review_id), None)

    def latest(self, version_id: UUID | None) -> StoredReview | None:
        found = [row for row in self.rows if row.version_id == version_id]
        return max(found, key=lambda row: row.number) if found else None

    def located(self, version_id: UUID) -> Located | None:
        """The set, the item and the version, for a version of this campaign."""
        version = self.g.versions.get(version_id)
        if version is None:
            return None
        return next(((set_id, item, version) for set_id, items in self.g.items.items()
                     for item in items if item.id == version.item_id), None)

    def _replace(self, row: StoredReview) -> StoredReview:
        self.rows = [row if existing.id == row.id else existing for existing in self.rows]
        return row

    def shown_versions(self) -> list[Located]:
        """Every version shown by a current, delivered set."""
        return [(set_id, item, self.g.versions[item.current_version_id])
                for set_id, found in self.g.sets.items()
                if found.status.value in DELIVERED and self.g._current(found)
                for item in self.g.items[set_id]
                if item.status is ItemStatus.READY and item.current_version_id]

    # What the worker and the scheduler would do -------------------------------------------

    def queue(self, version_id: UUID, requested_by: UUID | None = None) -> Queued | str:
        last = self.latest(version_id)
        block = queue_block(last.status if last else None, last.number if last else 0)
        if block is not None:
            return block
        state = self.g.state
        assert state.plan_version_id is not None
        row = StoredReview(
            id=uuid4(), campaign_id=self.g.campaign_id, version_id=version_id,
            number=(last.number if last else 0) + 1, status="pending", job_id=uuid4(),
            requested_by=requested_by, reused_from=None, score=None, explanation=None,
            recommendation_kind=None, recommendation_text=None, criteria=None,
            brand_findings=None, channel_findings=None, policy_flags=(),
            policy_checklist=None, plan_version_id=state.plan_version_id,
            brand_version=state.brand_version, model=None, prompt_version=None,
            failure_code=None, retry_at=None, created_at=NOW, finished_at=None)
        self.rows.append(row)
        return Queued(row.id, row.job_id)

    def finish(self, review_id: UUID, score: int = 7, *, reused_from: UUID | None = None,
               flags: tuple[dict[str, Any], ...] = ()) -> StoredReview:
        row = self.by_id(review_id)
        assert row is not None and row.status == "pending"
        located = self.located(row.version_id)
        assert located is not None
        kind, text = RECOMMENDS[located[1].kind]
        return self._replace(replace(
            row, status="reviewed", score=score, explanation="Fits the brief.",
            recommendation_kind=kind, recommendation_text=text, reused_from=reused_from,
            criteria={"clarity": {"score": score, "suggestion": text}},
            brand_findings={"language": "match", "tone": "match"},
            channel_findings={"suitability": {"suitable": True, "note": ""},
                              "compatibility": {"outcome": "passed"}},
            policy_flags=flags, policy_checklist=POLICY_CHECKLIST, model="fixture",
            prompt_version="review.v1", finished_at=NOW))

    def fail(self, review_id: UUID, code: str = "provider_unavailable",
             retry_at: datetime | None = None) -> StoredReview:
        row = self.by_id(review_id)
        assert row is not None and row.status == "pending"
        return self._replace(replace(row, status="review_failed", failure_code=code,
                                     retry_at=retry_at, finished_at=NOW))

    def review_shown(self, scores: Callable[[Item], int] = lambda item: 7) -> None:
        """Every shown version without a finished review gets one, as after a set closes and
        the review worker ran: a waiting review is finished, a missing one queued first."""
        for _, item, version in self.shown_versions():
            last = self.latest(version.id)
            if last is not None and last.status == "pending":
                self.finish(last.id, scores(item))
                continue
            queued = self.queue(version.id)
            if isinstance(queued, Queued):
                self.finish(queued.review_id, scores(item))

    def void(self, operation_id: UUID) -> None:
        """An accepted action failed: its recommendation can be decided again."""
        self.decided = {review: decision for review, decision in self.decided.items()
                        if decision[1] != operation_id}

    # The rules both stores share ------------------------------------------------------------

    def shown_item(self, campaign_id: UUID, version_id: UUID) -> Located:
        located = self.located(version_id) if campaign_id == self.g.campaign_id else None
        if located is None:
            raise GenerationRefused("not_found")
        set_id, item, _ = located
        found = self.g.sets[set_id]
        if not self.g.state.editable:
            raise GenerationRefused("content_locked")
        if found.status.value not in DELIVERED or not self.g._current(found):
            raise GenerationRefused("set_stale")
        if item.status is not ItemStatus.READY or item.current_version_id != version_id:
            raise GenerationRefused("stale_version")
        return located

    def open(self, campaign_id: UUID, review_id: UUID,
             shown_version_id: UUID | None) -> StoredReview:
        review = self.by_id(review_id)
        if review is None or review.campaign_id != campaign_id:
            raise GenerationRefused("not_found")
        if not review.done or review.version_id != shown_version_id:
            raise GenerationRefused("stale_version")
        if review_id in self.decided:
            raise GenerationRefused("already_decided")
        return review

    # The store ---------------------------------------------------------------------------

    async def shown(self, member: Member, campaign_id: UUID) -> ReviewList | None:
        if campaign_id != self.g.campaign_id:
            return None
        found = [(set_id, item, version, self.latest(version.id))
                 for set_id, item, version in self.shown_versions()]
        reviewed = [row for row in found if row[3] is not None]
        first = prioritized([(review.id, item.kind, item.slot, review.score)
                             for _, item, _, review in reviewed
                             if review is not None and review.score is not None])
        entries = tuple(
            ReviewEntry(review, item.id, set_id, item.kind, item.slot, version.number,
                        self.decided.get(review.id, (None, None))[0],  # type: ignore[arg-type]
                        review.id == first)
            for set_id, item, version, review in reviewed if review is not None)
        return ReviewList(entries, len(found) - len(reviewed))

    async def again(self, member: Member, campaign_id: UUID, version_id: UUID) -> Queued:
        self.shown_item(campaign_id, version_id)
        queued = self.queue(version_id, member.user_id)
        if isinstance(queued, str):
            raise GenerationRefused(queued)  # type: ignore[arg-type]
        return queued

    async def reject(self, member: Member, campaign_id: UUID, review_id: UUID) -> UUID:
        review = self.by_id(review_id)
        if review is None or review.campaign_id != campaign_id:
            raise GenerationRefused("not_found")
        _, item, _ = self.shown_item(campaign_id, review.version_id)
        self.open(campaign_id, review_id, item.current_version_id)
        self.decided[review_id] = ("rejected", None)
        return uuid4()


class ReviewedStudio(FakeStudio):
    """The studio store with the one action a review can start."""

    def __init__(self, generations: FakeGenerations, reviews: FakeReviews) -> None:
        super().__init__(generations)
        self.reviews = reviews

    async def accept(self, member: Member, campaign_id: UUID, review_id: UUID,
                     gate: Callable[[Work], PaidGate]) -> Started:
        review = self.reviews.by_id(review_id)
        located = (self.reviews.located(review.version_id)
                   if review is not None and campaign_id == self.g.campaign_id else None)
        if review is None or located is None:
            raise GenerationRefused("not_found")
        set_id, item, _ = located
        self.g.open(campaign_id, set_id)
        self.reviews.open(campaign_id, review_id, item.current_version_id)
        shown = self.g.versions[review.version_id]
        started = await self.start(member, campaign_id, set_id, item.id,
                                   Action.RECOMMENDATION, recommendation_args(review),
                                   shown.number, gate)
        self.reviews.decided[review_id] = ("accepted", started.operation_id)
        return started

    def fail(self, job_id: UUID, code: str) -> None:
        super().fail(job_id, code)
        self.reviews.void(self.by_job(job_id).id)


class FakeSelections:
    def __init__(self, generations: FakeGenerations, reviews: FakeReviews) -> None:
        self.g, self.r = generations, reviews
        self.selection_id: UUID | None = None
        self.choice = Selection()
        self.approvals: list[Approval] = []
        # Why approvals were withdrawn, oldest first.
        self.withdrawn: list[str] = []
        generations.marks = self.marks

    # What the database triggers do -----------------------------------------------------------

    def _withdraw(self, reason: str) -> None:
        standing = [approval for approval in self.approvals if approval.standing]
        if not standing:
            return
        self.approvals = [replace(approval, superseded_at=NOW) if approval.standing
                          else approval for approval in self.approvals]
        self.withdrawn.append(reason)
        if self.g.state.stage == STAGE_APPROVED:
            self.g.state = replace(self.g.state, stage=STAGE_REVIEW)

    def _item(self, item_id: UUID) -> tuple[UUID, Item]:
        return next((set_id, item) for set_id, items in self.g.items.items()
                    for item in items if item.id == item_id)

    def sync(self) -> None:
        """A selected item that shows a new version is followed; a side whose set is no
        longer current is cleared. Either withdraws a standing approval."""
        chosen = [item_id for item_id in (self.choice.visual_item_id,
                                          self.choice.copy_item_id) if item_id is not None]
        gone = frozenset(item_id for item_id in chosen
                         if not self.g._current(self.g.sets[self._item(item_id)[0]]))
        cleared = self.choice.without(gone)
        if cleared is not self.choice:
            self.choice = cleared
            self._withdraw("set_stale")
        for item_id in chosen:
            current = self._item(item_id)[1].current_version_id
            followed = (self.choice.follow(item_id, current)
                        if item_id not in gone and current is not None else self.choice)
            if followed is not self.choice:
                self.choice = followed
                self._withdraw("item_changed")

    # Reads -----------------------------------------------------------------------------------

    def marks(self, items: tuple[Item, ...]) -> dict[UUID, Mark]:
        """What the set detail reads: the latest review of each shown version, and the
        selection."""
        self.sync()
        chosen = {self.choice.visual_item_id, self.choice.copy_item_id}
        found: dict[UUID, Mark] = {}
        for item in items:
            review = self.r.latest(item.current_version_id)
            if review is not None:
                found[item.id] = Mark(review.id, review.status, review.score, item.id in chosen)
            elif item.id in chosen:
                found[item.id] = Mark(selected=True)
        return found

    def _generating(self) -> bool:
        return (self.g.state.stage == STAGE_GENERATING
                or any(found.status is SetStatus.RUNNING for found in self.g.sets.values()))

    def state(self) -> SelectionState:
        self.sync()
        choice = self.choice

        def side(item_id: UUID | None, version_id: UUID | None) -> Side:
            if item_id is None or version_id is None:
                return Side()
            review = self.r.latest(version_id)
            running = any(op.running and op.item_id == item_id for op in self.g.operations)
            return Side(version_id, review.status if review else None, running)

        def finished(version_id: UUID | None) -> UUID | None:
            review = self.r.latest(version_id)
            return review.id if review and review.done else None

        facts = GateFacts(side(choice.visual_item_id, choice.visual_version_id),
                          side(choice.copy_item_id, choice.copy_version_id),
                          plan_approved=self.g.state.plan_version_id is not None,
                          generating=self._generating())
        fingerprint = selection_fingerprint(
            self.g.campaign_id, choice.visual_version_id, choice.copy_version_id,
            finished(choice.visual_version_id), finished(choice.copy_version_id),
            self.g.state.plan_version_id, choice.destination_url)
        return SelectionState(
            self.g.campaign_id, self.selection_id, choice, self.g.state.stage, fingerprint,
            blockers(facts), self.r.latest(choice.visual_version_id),
            self.r.latest(choice.copy_version_id), tuple(reversed(self.approvals)))

    # The store -------------------------------------------------------------------------------

    async def get(self, member: Member, campaign_id: UUID) -> SelectionState | None:
        return self.state() if campaign_id == self.g.campaign_id else None

    def _choose(self, wanted: ItemKind, version_id: UUID, choice: Selection) -> Selection:
        located = self.r.located(version_id)
        if located is None:
            raise SelectionRefused("not_found")
        set_id, item, _ = located
        found = self.g.sets[set_id]
        current = found.status if self.g._current(found) else SetStatus.STALE
        problem = choice_problem(wanted, item.kind, item.status,
                                 item.current_version_id == version_id, current)
        if problem is not None:
            raise SelectionRefused("selection_invalid", reasons=(problem,),
                                   revision=choice.revision)
        return choice.choose(wanted, item.id, version_id)

    async def put(self, member: Member, campaign_id: UUID, visual_version_id: UUID | None,
                  copy_version_id: UUID | None, expected_revision: int,
                  destination_url: str | None = None) -> Selected:
        if campaign_id != self.g.campaign_id:
            raise SelectionRefused("not_found")
        if not self.g.state.editable:
            raise SelectionRefused("content_locked")
        if self._generating():
            raise SelectionRefused("generation_in_progress")
        before = self.state()
        if expected_revision != before.choice.revision:
            raise SelectionRefused("stale_revision", revision=before.choice.revision,
                                   fingerprint=before.fingerprint)
        choice = before.choice
        for wanted, version_id in ((ItemKind.VISUAL, visual_version_id),
                                   (ItemKind.COPY, copy_version_id)):
            if version_id is not None:
                choice = self._choose(wanted, version_id, choice)
        if destination_url is not None:
            choice = choice.link_to(destination_url)
        if choice is before.choice:
            return Selected(before, approval_withdrawn=False)
        self.selection_id = self.selection_id or uuid4()
        # One write, so one revision, however many sides it changed.
        self.choice = replace(choice, revision=before.choice.revision + 1)
        self._withdraw("selection_changed")
        for version_id in (choice.visual_version_id, choice.copy_version_id):
            if version_id is not None and self.r.latest(version_id) is None:
                self.r.queue(version_id)
        after = self.state()
        return Selected(after, before.approved and not after.approved)

    async def decide(self, member: Member, campaign_id: UUID, target_version: int,
                     fingerprint: str, decision: Any, feedback: str | None) -> Decided:
        if campaign_id != self.g.campaign_id:
            raise SelectionRefused("not_found")
        state = self.state()
        refusal = decision_refusal(
            decision, approved=state.approved, stage=state.stage, blockers=state.blockers,
            revision=state.choice.revision, fingerprint=state.fingerprint,
            seen_revision=target_version, seen_fingerprint=fingerprint)
        if refusal is not None:
            raise refusal
        approval = Approval(
            id=uuid4(), campaign_id=campaign_id, gate="g2", target_id=state.selection_id,
            target_version=target_version, fingerprint=fingerprint, decision=decision,
            feedback=feedback, decided_by=member.user_id,
            role_at_decision=member.role.value, decided_at=NOW, superseded_at=None)
        self.approvals.append(approval)
        stage = STAGE_REVIEW
        if decision == "approved":
            self.g.state = replace(self.g.state, stage=STAGE_APPROVED)
            stage = STAGE_APPROVED
        return Decided(approval, stage)
