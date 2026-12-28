"""Selection and G2 rules (FR-048, FR-064, FR-077, D42): what an approval names, what blocks
it, how the selection follows its items, and the two invariants over random histories."""

import hashlib
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from hypothesis import settings
from hypothesis import strategies as st
from hypothesis.stateful import RuleBasedStateMachine, invariant, rule

from adaura.domain.creative.generation import (
    STAGE_APPROVED,
    STAGE_INPUT,
    STAGE_REVIEW,
    ItemKind,
    ItemStatus,
    SetStatus,
)
from adaura.domain.creative.selection import (
    FINGERPRINT_RECIPE,
    GateFacts,
    Selection,
    SelectionRefused,
    Side,
    blockers,
    choice_problem,
    decision_refusal,
    destination_link,
    selection_fingerprint,
    stage_after,
)

VISUAL, COPY = ItemKind.VISUAL, ItemKind.COPY
READY = Side(uuid4(), "reviewed")


# Fingerprint -------------------------------------------------------------------------------------


def test_the_fingerprint_is_the_documented_recipe() -> None:
    parts = [uuid4() for _ in range(6)]
    expected = hashlib.sha256(
        "|".join(["g2.v1", *(str(part) for part in parts)]).encode()).hexdigest()
    assert FINGERPRINT_RECIPE == "g2.v1"
    assert selection_fingerprint(*parts) == expected
    assert len(expected) == 64 and expected == expected.lower()


def test_the_website_link_is_part_of_what_is_approved() -> None:
    """An approval given before links existed keeps its value; with a link the recipe is v2."""
    parts = [uuid4() for _ in range(6)]
    link = "https://shop.example.com/lawn"
    expected = hashlib.sha256(
        "|".join(["g2.v2", *(str(part) for part in parts), link]).encode()).hexdigest()
    assert selection_fingerprint(*parts, link) == expected
    assert selection_fingerprint(*parts, None) == selection_fingerprint(*parts) != expected
    assert selection_fingerprint(*parts, link + "?a=1") != expected


def test_changing_the_link_is_one_change_and_repeating_it_is_none() -> None:
    first = Selection(revision=3).link_to("https://shop.example.com/a")
    assert (first.destination_url, first.revision) == ("https://shop.example.com/a", 4)
    assert first.link_to("https://shop.example.com/a") is first
    # The link belongs to the ad, not to a picture: it stays when a set becomes stale.
    assert first.without(frozenset({uuid4()})).destination_url == first.destination_url


def test_a_link_that_is_no_public_web_address_is_refused() -> None:
    assert destination_link(" shop.example.com/a ") == "https://shop.example.com/a"
    # What a person cannot see in the address must not reach the ad either.
    for wrong in ("javascript:alert(1)", "https://shop.example.com/a b",
                  "https://shop.example.com/a\nb", "https://shop.example.com/\u202ea", ""):
        with pytest.raises(SelectionRefused, match="invalid_link"):
            destination_link(wrong)


def test_every_input_changes_the_fingerprint_and_so_does_swapping_the_versions() -> None:
    parts = [uuid4() for _ in range(6)]
    first = selection_fingerprint(*parts)
    assert first == selection_fingerprint(*parts)
    for position in range(6):
        changed = [*parts]
        changed[position] = uuid4()
        assert selection_fingerprint(*changed) != first
    campaign, visual, copy, visual_review, copy_review, plan = parts
    assert selection_fingerprint(campaign, copy, visual, visual_review, copy_review,
                                 plan) != first
    assert selection_fingerprint(campaign, visual, copy, copy_review, visual_review,
                                 plan) != first


def test_nothing_incomplete_has_a_fingerprint() -> None:
    parts: list[UUID | None] = [uuid4() for _ in range(6)]
    for position in range(1, 6):
        missing = [*parts]
        missing[position] = None
        assert selection_fingerprint(*missing) is None  # type: ignore[arg-type]


# Blockers ----------------------------------------------------------------------------------------


def test_a_reviewed_pair_with_a_standing_plan_can_be_approved() -> None:
    assert blockers(GateFacts(READY, READY)) == ()


@pytest.mark.parametrize(("facts", "expected"), [
    (GateFacts(Side(), READY), ("no_visual",)),
    (GateFacts(READY, Side()), ("no_copy",)),
    (GateFacts(Side(), Side()), ("no_visual", "no_copy")),
    (GateFacts(Side(uuid4()), READY), ("visual_review_missing",)),
    (GateFacts(Side(uuid4(), "skipped"), READY), ("visual_review_missing",)),
    (GateFacts(READY, Side(uuid4(), "pending")), ("copy_review_pending",)),
    (GateFacts(READY, Side(uuid4(), "review_failed")), ("copy_review_failed",)),
    (GateFacts(replace(READY, in_progress=True), READY), ("visual_in_progress",)),
    (GateFacts(READY, Side(uuid4(), "pending", in_progress=True)),
     ("copy_in_progress", "copy_review_pending")),
    (GateFacts(READY, READY, plan_approved=False), ("plan_not_approved",)),
    (GateFacts(READY, READY, generating=True), ("generation_in_progress",)),
    (GateFacts(Side(), Side(uuid4()), plan_approved=False, generating=True),
     ("plan_not_approved", "generation_in_progress", "no_visual", "copy_review_missing")),
])
def test_everything_in_the_way_of_an_approval_is_listed(facts: GateFacts,
                                                        expected: tuple[str, ...]) -> None:
    assert blockers(facts) == expected


def test_the_stage_after_content_settles() -> None:
    assert stage_after(approved=True, reviewable=True) == STAGE_APPROVED == "content_approved"
    assert stage_after(approved=True, reviewable=False) == STAGE_APPROVED
    assert stage_after(approved=False, reviewable=True) == STAGE_REVIEW
    assert stage_after(approved=False, reviewable=False) == STAGE_INPUT


# Choosing ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(("wanted", "kind", "status", "shown", "set_status", "problem"), [
    (VISUAL, VISUAL, ItemStatus.READY, True, SetStatus.COMPLETE, None),
    (COPY, COPY, ItemStatus.READY, True, SetStatus.PARTIAL, None),
    (VISUAL, COPY, ItemStatus.READY, True, SetStatus.COMPLETE, "wrong_kind"),
    (COPY, VISUAL, ItemStatus.READY, True, SetStatus.COMPLETE, "wrong_kind"),
    (VISUAL, VISUAL, ItemStatus.READY, False, SetStatus.COMPLETE, "not_shown"),
    (VISUAL, VISUAL, ItemStatus.FAILED, True, SetStatus.PARTIAL, "item_not_ready"),
    (VISUAL, VISUAL, ItemStatus.READY, True, SetStatus.STALE, "set_not_current"),
    (VISUAL, VISUAL, ItemStatus.READY, True, SetStatus.RUNNING, "set_not_current"),
    (VISUAL, VISUAL, ItemStatus.READY, True, SetStatus.FAILED, "set_not_current"),
])
def test_only_a_shown_version_of_a_ready_item_in_a_current_set_can_be_selected(
        wanted: ItemKind, kind: ItemKind, status: ItemStatus, shown: bool,
        set_status: SetStatus, problem: str | None) -> None:
    assert choice_problem(wanted, kind, status, shown, set_status) == problem


def test_choosing_raises_the_revision_only_for_a_real_change() -> None:
    visual, text, v1, t1 = uuid4(), uuid4(), uuid4(), uuid4()
    one = Selection().choose(VISUAL, visual, v1)
    assert (one.visual_item_id, one.visual_version_id, one.revision) == (visual, v1, 1)
    assert (one.copy_item_id, one.copy_version_id) == (None, None)
    two = one.choose(COPY, text, t1)
    assert (two.copy_item_id, two.copy_version_id, two.revision) == (text, t1, 2)
    # The same pair again is no change: the object and its revision stay.
    assert two.choose(VISUAL, visual, v1) is two and two.choose(COPY, text, t1) is two
    other = uuid4()
    assert two.choose(VISUAL, other, v1).revision == 3


def test_the_selection_follows_a_selected_item_and_ignores_the_others() -> None:
    visual, text, v1, t1, v2 = uuid4(), uuid4(), uuid4(), uuid4(), uuid4()
    chosen = Selection().choose(VISUAL, visual, v1).choose(COPY, text, t1)
    moved = chosen.follow(visual, v2)
    assert (moved.visual_version_id, moved.copy_version_id, moved.revision) == (v2, t1, 3)
    assert chosen.follow(uuid4(), uuid4()) is chosen
    assert moved.follow(visual, v2) is moved  # a replayed write changes nothing


def test_a_stale_set_clears_the_sides_it_held() -> None:
    visual, text, v1, t1 = uuid4(), uuid4(), uuid4(), uuid4()
    chosen = Selection().choose(VISUAL, visual, v1).choose(COPY, text, t1)
    half = chosen.without(frozenset({visual, uuid4()}))
    assert (half.visual_item_id, half.visual_version_id) == (None, None)
    assert (half.copy_item_id, half.copy_version_id, half.revision) == (text, t1, 3)
    assert chosen.without(frozenset({uuid4()})) is chosen
    empty = chosen.without(frozenset({visual, text}))
    assert replace(empty, revision=0) == Selection() and empty.revision == 3


# The G2 decision ---------------------------------------------------------------------------------

SEEN = "f" * 64


@pytest.mark.parametrize(("decision", "changed", "code"), [
    ("approved", {}, None),
    ("rejected", {}, None),
    # A rejection may be stored while a review is open; an approval may not.
    ("rejected", {"blockers": ("copy_review_pending",)}, None),
    ("approved", {"blockers": ("copy_review_pending",)}, "selection_invalid"),
    ("rejected", {"fingerprint": None, "blockers": ("no_copy",)}, "selection_invalid"),
    ("approved", {"revision": 4}, "stale_approval"),
    ("approved", {"fingerprint": "e" * 64}, "stale_approval"),
    ("approved", {"stage": STAGE_INPUT}, "not_in_review"),
    # The most lasting reason wins: reloading does not help while any of these holds.
    ("approved", {"approved": True, "stage": STAGE_APPROVED, "revision": 4}, "already_approved"),
    ("approved", {"blockers": ("plan_not_approved", "no_copy"), "fingerprint": None},
     "plan_not_approved"),
    ("rejected", {"blockers": ("generation_in_progress",), "revision": 4},
     "generation_in_progress"),
])
def test_a_decision_is_refused_for_the_most_lasting_reason(
        decision: Any, changed: dict[str, Any], code: str | None) -> None:
    state: dict[str, Any] = {"approved": False, "stage": STAGE_REVIEW, "blockers": (),
                             "revision": 3, "fingerprint": SEEN, **changed}
    refusal = decision_refusal(decision, seen_revision=3, seen_fingerprint=SEEN, **state)
    assert (refusal.code if refusal else None) == code
    if code == "selection_invalid":
        assert refusal is not None and refusal.reasons == state["blockers"]
    if code == "stale_approval":
        assert refusal is not None
        assert (refusal.revision, refusal.fingerprint) == (state["revision"],
                                                           state["fingerprint"])


# The two invariants over random histories -------------------------------------------------------

SETS = (0, 1)
SLOTS = (0, 1, 2, 3)


class Campaign(RuleBasedStateMachine):
    """A campaign with two sets of two visuals and two texts. Every rule is something a
    member, a worker or a trigger can do; the model applies the rules of this module the way
    the database does. After each step both invariants must hold."""

    def __init__(self) -> None:
        super().__init__()
        self.campaign, self.plan = uuid4(), uuid4()
        self.items = {(s, n): uuid4() for s in SETS for n in SLOTS}
        self.kinds = {item: VISUAL if n < 2 else COPY for (_, n), item in self.items.items()}
        self.shown = {item: uuid4() for item in self.items.values()}
        self.reviews: dict[UUID, UUID] = {}
        self.stale: set[int] = set()
        self.selection = Selection()
        self.approval: str | None = None
        self.stage = STAGE_REVIEW

    def fingerprint(self) -> str | None:
        chosen = self.selection
        return selection_fingerprint(
            self.campaign, chosen.visual_version_id, chosen.copy_version_id,
            self.reviews.get(chosen.visual_version_id) if chosen.visual_version_id else None,
            self.reviews.get(chosen.copy_version_id) if chosen.copy_version_id else None,
            self.plan)

    def withdraw(self) -> None:
        self.approval = None
        if self.stage == STAGE_APPROVED:
            self.stage = STAGE_REVIEW

    def move(self, selection: Selection) -> None:
        if selection is not self.selection:
            assert selection.revision == self.selection.revision + 1
            self.selection = selection
            self.withdraw()

    def side(self, version: UUID | None) -> Side:
        return Side(version, "reviewed" if version in self.reviews else None)

    @rule(key=st.tuples(st.sampled_from(SETS), st.sampled_from(SLOTS)))
    def choose(self, key: tuple[int, int]) -> None:
        item = self.items[key]
        status = SetStatus.STALE if key[0] in self.stale else SetStatus.COMPLETE
        if choice_problem(self.kinds[item], self.kinds[item], ItemStatus.READY, True,
                          status) is None:
            self.move(self.selection.choose(self.kinds[item], item, self.shown[item]))

    @rule(key=st.tuples(st.sampled_from(SETS), st.sampled_from(SLOTS)))
    def edit(self, key: tuple[int, int]) -> None:
        """Any item action: the item shows a new version, which has no review yet."""
        if key[0] not in self.stale:
            item = self.items[key]
            self.shown[item] = uuid4()
            self.move(self.selection.follow(item, self.shown[item]))

    @rule(key=st.tuples(st.sampled_from(SETS), st.sampled_from(SLOTS)))
    def review(self, key: tuple[int, int]) -> None:
        """A version is reviewed once; its review never changes afterwards."""
        self.reviews.setdefault(self.shown[self.items[key]], uuid4())

    @rule(number=st.sampled_from(SETS))
    def go_stale(self, number: int) -> None:
        self.stale.add(number)
        self.move(self.selection.without(frozenset(
            item for (s, _), item in self.items.items() if s == number)))
        self.stage = stage_after(self.approval is not None, len(self.stale) < len(SETS))

    @rule()
    def new_plan(self) -> None:
        self.plan = uuid4()
        self.withdraw()

    @rule()
    def approve(self) -> None:
        facts = GateFacts(self.side(self.selection.visual_version_id),
                          self.side(self.selection.copy_version_id))
        if self.stage == STAGE_REVIEW and not blockers(facts):
            self.approval = self.fingerprint()
            assert self.approval is not None
            self.stage = STAGE_APPROVED

    @invariant()
    def an_approval_names_what_is_selected_now(self) -> None:
        assert self.approval is None or self.approval == self.fingerprint()

    @invariant()
    def an_approved_stage_has_an_approval(self) -> None:
        assert (self.stage == STAGE_APPROVED) == (self.approval is not None)

    @invariant()
    def the_selection_only_names_what_current_items_show(self) -> None:
        chosen = self.selection
        for item, version in ((chosen.visual_item_id, chosen.visual_version_id),
                              (chosen.copy_item_id, chosen.copy_version_id)):
            assert (item is None) == (version is None)
            if item is not None:
                assert self.shown[item] == version
                assert next(s for (s, _), i in self.items.items() if i == item) not in self.stale


Campaign.TestCase.settings = settings(max_examples=60, stateful_step_count=40, deadline=None)
TestCampaign = Campaign.TestCase
