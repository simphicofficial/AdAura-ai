"""Selection and content approval, G2 (FR-048, FR-064, FR-077, D42). Pure: no I/O.

A campaign has at most one selection: one visual and one text, each the version its item
shows, and the page the ad opens. G2 is an Owner's or Editor's approval of exactly that ad. It
is a database gate: the approval row and the stage change are one transaction, and no workflow
thread waits.

The database enforces these rules (migration ``content_review``); this module is the same
rules in Python, for answers a member reads before they act, for the fakes, and for the
tests that compare both.

What must stay true (the two invariants every test of this slice asserts):

1. A standing G2 always names what is selected now: its fingerprint equals
   ``selection_fingerprint`` of the campaign. Anything that changes an input of the
   fingerprint withdraws the approval in the same transaction.
2. A campaign at stage ``content_approved`` always has a standing G2.

``selection_fingerprint`` has a twin in SQL. The two must give the same value for the same
inputs; ``Desk.sound`` in ``tests/integration/review_desk.py`` compares them after every step
of the cloud tests, and ``test_review_cloud.py`` checks that changing any input changes the
value. Change both together, and change
``FINGERPRINT_RECIPE`` with them.
"""

import hashlib
from dataclasses import dataclass, replace
from typing import Literal
from uuid import UUID

from adaura.domain.creative.format_rules import is_hidden
from adaura.domain.creative.generation import (
    STAGE_APPROVED,
    STAGE_INPUT,
    STAGE_REVIEW,
    ItemKind,
    ItemStatus,
    SetStatus,
)
from adaura.domain.web_address import InvalidWebAddress, public_web_address

# ``g2.v1`` names an ad without a website link, as every approval before D64 did; ``g2.v2``
# also names the link. A new input gets a new recipe, so an earlier approval keeps standing.
FINGERPRINT_RECIPE = "g2.v1"
FINGERPRINT_RECIPE_LINK = "g2.v2"

# Why G2 was withdrawn, as written to the audit log.
WithdrawReason = Literal["item_changed", "selection_changed", "set_stale", "new_plan"]
ReviewStatus = Literal["pending", "reviewed", "review_failed", "skipped"]
# Why a version cannot be selected (409 ``selection_invalid``).
ChoiceProblem = Literal["wrong_kind", "item_not_ready", "not_shown", "set_not_current"]


# Why a selection or a G2 decision was refused. ``selection_invalid`` carries the reasons
# (a ``ChoiceProblem`` or the blockers); ``stale_revision`` and ``stale_approval`` carry the
# revision and fingerprint that stand now, so the screen can show what changed.
SelectionRefusal = Literal[
    "not_found", "forbidden", "content_locked", "generation_in_progress", "stale_revision",
    "selection_invalid", "stale_approval", "not_in_review", "already_approved",
    "plan_not_approved", "gate_unavailable", "invalid_link",
]


class SelectionRefused(Exception):
    def __init__(self, code: SelectionRefusal, *, reasons: tuple[str, ...] = (),
                 revision: int | None = None, fingerprint: str | None = None) -> None:
        super().__init__(code)
        self.code: SelectionRefusal = code
        self.reasons = reasons
        self.revision = revision
        self.fingerprint = fingerprint


def selection_fingerprint(campaign_id: UUID, visual_version_id: UUID | None,
                          copy_version_id: UUID | None, visual_review_id: UUID | None,
                          copy_review_id: UUID | None, plan_version_id: UUID | None,
                          destination_url: str | None = None) -> str | None:
    """What a G2 approval names: the campaign, both selected versions, the review of each, the
    approved plan and the page the ad opens. ``None`` while a version, a review or the plan is
    missing, so nothing incomplete can be approved. The order of the parts is part of the
    recipe: swapping the two versions gives another value."""
    parts = (campaign_id, visual_version_id, copy_version_id, visual_review_id,
             copy_review_id, plan_version_id)
    if any(part is None for part in parts):
        return None
    # The link comes last, so no character in it can be read as the end of another part.
    text = "|".join((FINGERPRINT_RECIPE, *(str(part) for part in parts))
                    if destination_url is None else
                    (FINGERPRINT_RECIPE_LINK, *(str(part) for part in parts), destination_url))
    return hashlib.sha256(text.encode()).hexdigest()


# What stands in the way of G2 --------------------------------------------------------------------


@dataclass(frozen=True)
class Side:
    """One half of the selection, as G2 sees it."""

    version_id: UUID | None = None
    # The latest review of that version, if any.
    review: ReviewStatus | None = None
    # An action is running on the selected item: what it shows is about to change.
    in_progress: bool = False


@dataclass(frozen=True)
class GateFacts:
    visual: Side
    copy: Side
    # G1 stands on the latest plan.
    plan_approved: bool = True
    # A set of the campaign is being generated.
    generating: bool = False


_NOT_REVIEWED: dict[ReviewStatus | None, str] = {
    None: "review_missing", "skipped": "review_missing", "pending": "review_pending",
    "review_failed": "review_failed",
}


def blockers(facts: GateFacts) -> tuple[str, ...]:
    """Everything that stops an approval now, in a fixed order, so a member sees the whole
    list at once. Empty means G2 can be approved. The review is required: there is no way
    to approve content that was not reviewed (FR-069, FR-077)."""
    found: list[str] = []
    if not facts.plan_approved:
        found.append("plan_not_approved")
    if facts.generating:
        found.append("generation_in_progress")
    for name, side in (("visual", facts.visual), ("copy", facts.copy)):
        if side.version_id is None:
            found.append(f"no_{name}")
            continue
        if side.in_progress:
            found.append(f"{name}_in_progress")
        if side.review != "reviewed":
            found.append(f"{name}_{_NOT_REVIEWED[side.review]}")
    return tuple(found)


def stage_after(approved: bool, reviewable: bool) -> str:
    """The stage of a campaign whose content just settled (a set closed, an input changed):
    approved while a G2 stands, in review while a current set has a visual and a text, and
    back at its inputs otherwise."""
    if approved:
        return STAGE_APPROVED
    return STAGE_REVIEW if reviewable else STAGE_INPUT


def decision_refusal(decision: Literal["approved", "rejected"], *, approved: bool, stage: str,
                     blockers: tuple[str, ...], revision: int, fingerprint: str | None,
                     seen_revision: int, seen_fingerprint: str) -> SelectionRefused | None:
    """Why a G2 decision cannot be stored now, or None. One order for the store and the
    fakes, most lasting reason first, so a member is told to reload only when reloading
    would help. A decision names a complete pair: without a fingerprint there is nothing to
    approve or to reject. A rejection may be stored while a review is still open."""
    if approved:
        return SelectionRefused("already_approved")
    for lasting in ("plan_not_approved", "generation_in_progress"):
        if lasting in blockers:
            return SelectionRefused(lasting)
    if stage != STAGE_REVIEW:
        return SelectionRefused("not_in_review")
    if fingerprint is None or (decision == "approved" and blockers):
        return SelectionRefused("selection_invalid", reasons=blockers, revision=revision)
    if (seen_revision, seen_fingerprint) != (revision, fingerprint):
        return SelectionRefused("stale_approval", revision=revision, fingerprint=fingerprint)
    return None


# The selection -----------------------------------------------------------------------------------


def choice_problem(wanted: ItemKind, kind: ItemKind, status: ItemStatus, shown: bool,
                   set_status: SetStatus) -> ChoiceProblem | None:
    """Why this version cannot be selected for the ``wanted`` side, or ``None``. A shown
    version can be selected at once: its review is required at G2, not here, so an edit to a
    selected item can become the selection (FR-062, FR-065)."""
    if kind is not wanted:
        return "wrong_kind"
    if set_status not in (SetStatus.COMPLETE, SetStatus.PARTIAL):
        return "set_not_current"
    if status is not ItemStatus.READY:
        return "item_not_ready"
    return None if shown else "not_shown"


def destination_link(raw: str) -> str:
    """The page the ad's button opens (FR-055), as it is stored and approved. AdAura never
    opens it, so it is checked as text only."""
    text = raw.strip()
    if any(char.isspace() or is_hidden(char) for char in text):
        raise SelectionRefused("invalid_link")
    try:
        return public_web_address(text)
    except InvalidWebAddress as error:
        raise SelectionRefused("invalid_link") from error


@dataclass(frozen=True)
class Selection:
    """A campaign's selection. ``revision`` rises with every real change; a G2 decision names
    the revision the member saw."""

    visual_item_id: UUID | None = None
    visual_version_id: UUID | None = None
    copy_item_id: UUID | None = None
    copy_version_id: UUID | None = None
    revision: int = 0
    # The page the ad's button opens. It belongs to the ad, so it stays when a picture or a
    # text is replaced.
    destination_url: str | None = None

    def _moved(self, changed: "Selection") -> "Selection":
        same = replace(changed, revision=self.revision) == self
        return self if same else replace(changed, revision=self.revision + 1)

    def choose(self, kind: ItemKind, item_id: UUID, version_id: UUID) -> "Selection":
        """A member picks a version. Picking what is already selected changes nothing, so an
        approval over it stands."""
        if kind is ItemKind.VISUAL:
            return self._moved(replace(self, visual_item_id=item_id,
                                       visual_version_id=version_id))
        return self._moved(replace(self, copy_item_id=item_id, copy_version_id=version_id))

    def link_to(self, url: str) -> "Selection":
        """A member names the page the ad opens. The same page again changes nothing."""
        return self._moved(replace(self, destination_url=url))

    def follow(self, item_id: UUID, version_id: UUID) -> "Selection":
        """An item shows a new version: a side that selected the item moves to it. Another
        item's change has no effect."""
        changed = self
        if item_id == self.visual_item_id:
            changed = replace(changed, visual_version_id=version_id)
        if item_id == self.copy_item_id:
            changed = replace(changed, copy_version_id=version_id)
        return self._moved(changed)

    def without(self, item_ids: frozenset[UUID]) -> "Selection":
        """The items' set is no longer current: a side that selected one of them is cleared."""
        changed = self
        if self.visual_item_id in item_ids:
            changed = replace(changed, visual_item_id=None, visual_version_id=None)
        if self.copy_item_id in item_ids:
            changed = replace(changed, copy_item_id=None, copy_version_id=None)
        return self._moved(changed)
