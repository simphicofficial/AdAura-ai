"""A campaign's selection and its approval, G2, through RLS (FR-048, FR-064, FR-077; D42).

A campaign selects one visual and one text, each the version its item shows, and names the
page the ad opens. An Owner or Editor approves exactly that ad. G2 is a database gate: the
approval row and the stage change are one transaction here, and no workflow thread waits for it.

* ``PostgresSelectionStore.put`` selects; ``decide`` approves or rejects; ``get`` is what a
  member reads first: the selection with its revision, its fingerprint and everything that
  still blocks an approval.
* ``approved_content`` is the only way later stages (the publishing package, P4) may read
  what was approved. It refuses unless a G2 stands over exactly what is selected now.

What must stay true (asserted after every step of the cloud tests, by ``Desk.sound`` in
``tests/integration/review_desk.py``):

1. A standing G2 always names what is selected now. The database withdraws it by trigger when
   a selected item shows a new version, the selection changes, a set becomes stale or a new
   plan is made. Nothing in this module withdraws it; this module only reports that it
   happened (``approval_withdrawn``).
2. A campaign at stage ``content_approved`` always has a standing G2.

Lock order: campaign, then set, then item, then selection, then approval. Every method takes
the campaign lock first; under it no shown version, set status or review can be approved
around, because every writer of those takes the same lock.

The fingerprint is computed here with ``domain.creative.selection.selection_fingerprint`` and
by the database with ``adaura.selection_fingerprint``. They must agree: the guard compares
the member's value with the database's, so a drift shows as every approval being refused,
never as a wrong approval.
"""

from dataclasses import dataclass
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import Snapshot, load_snapshot
from adaura.adapters.generations import Version, audit, load_item, load_set, load_versions
from adaura.adapters.item_operations import item_running
from adaura.adapters.planning import Approval, Decision, gate_decisions, load_approval
from adaura.adapters.postgres import together
from adaura.adapters.reviews import StoredReview, latest_reviews, queue_missing_reviews
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.creative.generation import (
    STAGE_APPROVED,
    STAGE_GENERATING,
    STAGE_REVIEW,
    ItemKind,
    SetStatus,
)
from adaura.domain.creative.selection import (
    GateFacts,
    Selection,
    SelectionRefused,
    Side,
    blockers,
    choice_problem,
    decision_refusal,
    selection_fingerprint,
)

GATE = "g2"


@dataclass(frozen=True)
class SelectionState:
    """What a member reads before they select or decide."""

    campaign_id: UUID
    # None until the first selection is made.
    selection_id: UUID | None
    choice: Selection
    stage: str
    # What an approval would name now; None while anything is missing.
    fingerprint: str | None
    blockers: tuple[str, ...]
    # The latest review of each selected version, by side.
    visual_review: StoredReview | None
    copy_review: StoredReview | None
    # Every G2 decision of the campaign, newest first.
    decisions: tuple[Approval, ...]

    @property
    def approved(self) -> bool:
        return any(decision.standing for decision in self.decisions)

    @property
    def ready_for_approval(self) -> bool:
        return not self.blockers and self.stage == STAGE_REVIEW and not self.approved


@dataclass(frozen=True)
class Selected:
    state: SelectionState
    # The change withdrew a standing approval: the screen reloads and asks again.
    approval_withdrawn: bool


@dataclass(frozen=True)
class Decided:
    approval: Approval
    stage: str


@dataclass(frozen=True)
class ApprovedContent:
    """What G2 approved, for the stages after it. Every ID is of an immutable row."""

    approval: Approval
    visual: Version
    copy: Version
    plan_version_id: UUID
    # Null for content approved before links were stored (D64). An ad cannot be published
    # without one, so the publishing package must refuse it (P4).
    destination_url: str | None


class ContentNotApproved(Exception):
    """No G2 stands over what is selected now."""


# Shared reads ---------------------------------------------------------------------------------

_SELECTION = ("select id, visual_item_id, visual_version_id, copy_item_id, copy_version_id,"
              " revision, destination_url from adaura.content_selections"
              " where business_id = %s and campaign_id = %s")
_SELECTION_LOCKED = _SELECTION + " for update"


async def load_selection(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                         lock: bool = False) -> tuple[UUID, Selection] | None:
    cursor = await conn.execute(_SELECTION_LOCKED if lock else _SELECTION,
                                (business_id, campaign_id))
    row = await cursor.fetchone()
    if row is None:
        return None
    return row[0], Selection(row[1], row[2], row[3], row[4], int(row[5]), row[6])


async def decisions(conn: AsyncConnection, business_id: UUID,
                    campaign_id: UUID) -> tuple[Approval, ...]:
    return tuple(await gate_decisions(conn, business_id, campaign_id, "g2"))


async def _set_running(conn: AsyncConnection, business_id: UUID, campaign_id: UUID) -> bool:
    cursor = await conn.execute(
        "select 1 from adaura.generation_sets where business_id = %s and campaign_id = %s"
        " and status = 'running' limit 1", (business_id, campaign_id))
    return await cursor.fetchone() is not None


@dataclass(frozen=True)
class _Stored:
    """What the database holds about a campaign's selection."""

    selection_id: UUID | None
    choice: Selection
    set_running: bool
    decisions: tuple[Approval, ...]


async def _load_stored(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                       lock: bool = False) -> _Stored:
    selection, set_running, decided = await together(
        conn, load_selection(conn, business_id, campaign_id, lock=lock),
        _set_running(conn, business_id, campaign_id), decisions(conn, business_id, campaign_id))
    selection_id, choice = selection if selection else (None, Selection())
    return _Stored(selection_id, choice, set_running, decided)


async def load_state(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                     snapshot: Snapshot, lock: bool = False) -> SelectionState:
    """The selection as G2 sees it now. ``lock`` takes the selection row, after the campaign
    row its caller already holds."""
    stored = await _load_stored(conn, business_id, campaign_id, lock=lock)
    return await _state(conn, business_id, campaign_id, snapshot, stored)


async def _running(conn: AsyncConnection, business_id: UUID, item_id: UUID | None) -> bool:
    return item_id is not None and await item_running(conn, business_id, item_id)


async def _state(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                 snapshot: Snapshot, stored: _Stored) -> SelectionState:
    choice = stored.choice
    reviews, visual_running, copy_running = await together(
        conn,
        latest_reviews(conn, business_id, [
            version for version in (choice.visual_version_id, choice.copy_version_id)
            if version]),
        _running(conn, business_id, choice.visual_item_id),
        _running(conn, business_id, choice.copy_item_id),
    )

    def side(item_id: UUID | None, version_id: UUID | None, running: bool) -> Side:
        if item_id is None or version_id is None:
            return Side()
        review = reviews.get(version_id)
        return Side(version_id, review.status if review else None, running)

    def finished(version_id: UUID | None) -> UUID | None:
        review = reviews.get(version_id) if version_id else None
        return review.id if review and review.done else None

    facts = GateFacts(
        side(choice.visual_item_id, choice.visual_version_id, visual_running),
        side(choice.copy_item_id, choice.copy_version_id, copy_running),
        plan_approved=snapshot.state.plan_version_id is not None,
        generating=stored.set_running or snapshot.state.stage == STAGE_GENERATING)
    fingerprint = selection_fingerprint(
        campaign_id, choice.visual_version_id, choice.copy_version_id,
        finished(choice.visual_version_id), finished(choice.copy_version_id),
        snapshot.state.plan_version_id, choice.destination_url)
    return SelectionState(
        campaign_id, stored.selection_id, choice, snapshot.state.stage, fingerprint,
        blockers(facts),
        reviews.get(choice.visual_version_id) if choice.visual_version_id else None,
        reviews.get(choice.copy_version_id) if choice.copy_version_id else None,
        stored.decisions)


async def approved_content(conn: AsyncConnection, business_id: UUID,
                           campaign_id: UUID) -> ApprovedContent:
    """The exact versions G2 approved (FR-077, FR-121). Raises ``ContentNotApproved`` unless
    the campaign is at ``content_approved`` and its standing G2 names what is selected now.
    The publishing package must be built from this and from nothing else."""
    snapshot = await load_snapshot(conn, business_id, campaign_id, lock=True)
    if snapshot is None or snapshot.state.stage != STAGE_APPROVED:
        raise ContentNotApproved
    state = await load_state(conn, business_id, campaign_id, snapshot, lock=True)
    standing = next((decision for decision in state.decisions if decision.standing), None)
    choice = state.choice
    if (standing is None or state.fingerprint is None
            or standing.fingerprint != state.fingerprint
            or standing.target_id != state.selection_id
            or choice.visual_version_id is None or choice.copy_version_id is None
            or snapshot.state.plan_version_id is None):
        raise ContentNotApproved
    versions = await load_versions(conn, business_id,
                                   [choice.visual_version_id, choice.copy_version_id])
    return ApprovedContent(standing, versions[choice.visual_version_id],
                           versions[choice.copy_version_id], snapshot.state.plan_version_id,
                           choice.destination_url)


# API store ------------------------------------------------------------------------------------


def _refusal(error: pg_errors.Error, stale: SelectionRefused) -> Exception:
    """What a database guard's refusal means to the member. The guards recheck what this
    module checked a moment ago, so reaching one means the facts moved or the role is wrong."""
    if error.sqlstate == "AD007":
        return SelectionRefused("forbidden")
    if error.sqlstate in ("AD006", "23514"):
        return stale
    return error


class SelectionStore(Protocol):
    async def get(self, member: Member, campaign_id: UUID) -> SelectionState | None: ...

    async def put(self, member: Member, campaign_id: UUID, visual_version_id: UUID | None,
                  copy_version_id: UUID | None, expected_revision: int,
                  destination_url: str | None = None) -> Selected: ...

    async def decide(self, member: Member, campaign_id: UUID, target_version: int,
                     fingerprint: str, decision: Decision, feedback: str | None) -> Decided: ...


class PostgresSelectionStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def get(self, member: Member, campaign_id: UUID) -> SelectionState | None:
        """Readable by every member, in any campaign state (FR-093)."""
        async with tenant_read(self._pool, member) as conn:
            snapshot, stored = await together(
                conn, load_snapshot(conn, member.business_id, campaign_id),
                _load_stored(conn, member.business_id, campaign_id))
            if snapshot is None:
                return None
            return await _state(conn, member.business_id, campaign_id, snapshot, stored)

    async def _choose(self, conn: AsyncConnection, member: Member, campaign_id: UUID,
                      wanted: ItemKind, version_id: UUID, snapshot: Snapshot,
                      choice: Selection) -> Selection:
        versions = await load_versions(conn, member.business_id, [version_id])
        version = versions.get(version_id)
        loaded = (await load_item(conn, member.business_id, version.item_id)
                  if version is not None else None)
        found = (await load_set(conn, member.business_id, loaded[1])
                 if loaded is not None else None)
        if loaded is None or found is None or found.campaign_id != campaign_id:
            raise SelectionRefused("not_found")
        item = loaded[0]
        current = (found.status if found.input_fingerprint == snapshot.state.fingerprint
                   else SetStatus.STALE)
        problem = choice_problem(wanted, item.kind, item.status,
                                 item.current_version_id == version_id, current)
        if problem is not None:
            raise SelectionRefused("selection_invalid", reasons=(problem,),
                                   revision=choice.revision)
        return choice.choose(wanted, item.id, version_id)

    async def put(self, member: Member, campaign_id: UUID, visual_version_id: UUID | None,
                  copy_version_id: UUID | None, expected_revision: int,
                  destination_url: str | None = None) -> Selected:
        """Select a visual, a text, the page the ad opens, or any of them together. What is
        not named keeps what it has. Selecting what is already selected changes nothing, so an
        approval over it stands. ``destination_url`` is a checked ``destination_link``."""
        business_id = member.business_id
        async with tenant_transaction(self._pool, member) as conn:
            snapshot = await load_snapshot(conn, business_id, campaign_id, lock=True)
            if snapshot is None:
                raise SelectionRefused("not_found")
            if not snapshot.state.editable:
                raise SelectionRefused("content_locked")
            if (snapshot.state.stage == STAGE_GENERATING
                    or await _set_running(conn, business_id, campaign_id)):
                raise SelectionRefused("generation_in_progress")
            before = await load_state(conn, business_id, campaign_id, snapshot, lock=True)
            if expected_revision != before.choice.revision:
                raise SelectionRefused("stale_revision", revision=before.choice.revision,
                                       fingerprint=before.fingerprint)
            choice = before.choice
            for wanted, version_id in ((ItemKind.VISUAL, visual_version_id),
                                       (ItemKind.COPY, copy_version_id)):
                if version_id is not None:
                    choice = await self._choose(conn, member, campaign_id, wanted, version_id,
                                                snapshot, choice)
            if destination_url is not None:
                choice = choice.link_to(destination_url)
            if choice is before.choice:
                return Selected(before, approval_withdrawn=False)
            values: tuple[Any, ...] = (choice.visual_item_id, choice.visual_version_id,
                                       choice.copy_item_id, choice.copy_version_id,
                                       choice.destination_url)
            try:
                if before.selection_id is None:
                    await conn.execute(
                        "insert into adaura.content_selections (business_id, campaign_id,"
                        " visual_item_id, visual_version_id, copy_item_id, copy_version_id,"
                        " destination_url) values (%s, %s, %s, %s, %s, %s, %s)",
                        (business_id, campaign_id, *values))
                else:
                    await conn.execute(
                        "update adaura.content_selections set visual_item_id = %s,"
                        " visual_version_id = %s, copy_item_id = %s, copy_version_id = %s,"
                        " destination_url = %s where business_id = %s and id = %s",
                        (*values, business_id, before.selection_id))
            except pg_errors.Error as error:
                raise _refusal(error, SelectionRefused(
                    "selection_invalid", reasons=("not_shown",),
                    revision=before.choice.revision)) from error
            # A selected version is reviewed even when its set alone could not be (a visual
            # of a visuals-only set chosen with a text of another set).
            await queue_missing_reviews(
                conn, business_id, campaign_id,
                item_ids=[item for item in (choice.visual_item_id, choice.copy_item_id)
                          if item is not None])
            # The stage may have moved: the database withdraws a standing approval itself.
            fresh = await load_snapshot(conn, business_id, campaign_id)
            assert fresh is not None
            after = await load_state(conn, business_id, campaign_id, fresh)
            withdrawn = before.approved and not after.approved
            await audit(conn, member, "content.selected", campaign_id, {
                "revision": after.choice.revision,
                "visual_version_id": _text(choice.visual_version_id),
                "copy_version_id": _text(choice.copy_version_id),
                "destination_url": choice.destination_url,
                "approval_withdrawn": withdrawn})
        return Selected(after, withdrawn)

    async def decide(self, member: Member, campaign_id: UUID, target_version: int,
                     fingerprint: str, decision: Decision, feedback: str | None) -> Decided:
        """Store a G2 decision on the selection the member saw (its revision and fingerprint).
        An approval moves the campaign to ``content_approved`` in the same transaction; a
        rejection stores the feedback and leaves the campaign in review. Nothing else ever
        moves a campaign past content review (FR-122)."""
        business_id = member.business_id
        async with tenant_transaction(self._pool, member) as conn:
            snapshot = await load_snapshot(conn, business_id, campaign_id, lock=True)
            if snapshot is None:
                raise SelectionRefused("not_found")
            state = await load_state(conn, business_id, campaign_id, snapshot, lock=True)
            refusal = decision_refusal(
                decision, approved=state.approved, stage=state.stage, blockers=state.blockers,
                revision=state.choice.revision, fingerprint=state.fingerprint,
                seen_revision=target_version, seen_fingerprint=fingerprint)
            if refusal is not None:
                raise refusal
            # The database guard checks all of it again; a race it catches reads as stale.
            stale = SelectionRefused("stale_approval", revision=state.choice.revision,
                                     fingerprint=state.fingerprint)
            try:
                cursor = await conn.execute(
                    "insert into adaura.approvals (business_id, campaign_id, gate, target_id,"
                    " target_version, fingerprint, decision, feedback)"
                    " values (%s, %s, 'g2', %s, %s, %s, %s::adaura.approval_decision, %s)"
                    " returning id",
                    (business_id, campaign_id, state.selection_id, target_version, fingerprint,
                     decision, feedback))
            except pg_errors.Error as error:
                raise _refusal(error, stale) from error
            row = await cursor.fetchone()
            assert row is not None
            approval = await load_approval(conn, row[0])
            assert approval is not None
            stage = STAGE_REVIEW
            if decision == "approved":
                # The database allows this stage only while the approval just stored stands.
                await conn.execute(
                    "update adaura.campaigns set stage = %s"
                    " where business_id = %s and id = %s and stage = %s",
                    (STAGE_APPROVED, business_id, campaign_id, STAGE_REVIEW))
                stage = STAGE_APPROVED
            await audit(conn, member, f"content.{decision}", campaign_id, {
                "gate": GATE, "approval_id": str(approval.id), "revision": target_version,
                "visual_version_id": _text(state.choice.visual_version_id),
                "copy_version_id": _text(state.choice.copy_version_id)})
        return Decided(approval, stage)


def _text(value: UUID | None) -> str | None:
    return str(value) if value is not None else None


__all__ = [
    "GATE", "ApprovedContent", "ContentNotApproved", "Decided", "PostgresSelectionStore",
    "Selected", "SelectionState", "SelectionStore", "approved_content", "decisions",
    "load_selection", "load_state",
]
