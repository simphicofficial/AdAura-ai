"""Studio rules (D38, D43): which action fits which item, what it costs, what it makes, and
every refusal that is decided before a job is queued."""

from dataclasses import dataclass, field, replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import SIZES, Copy, Finding
from adaura.domain.creative.generation import (
    SLOT_ATTEMPTS,
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    SetStatus,
)
from adaura.domain.creative.overlays import Overlay, OverlayKind, Spot
from adaura.domain.creative.studio import (
    ATTEMPTS,
    MAX_INSTRUCTION,
    MAX_SUGGESTION,
    MAX_VERSIONS,
    MIN_CHANGE,
    ORIGINS,
    PAID_OPERATIONS,
    RECOMMENDED,
    ROUTES,
    WORKS,
    Action,
    Context,
    Crop,
    ItemFacts,
    Work,
    changed,
    check_edit,
    check_instruction,
    check_item,
    clean_suggestion,
    crop_box,
    crop_of,
    is_derivative,
    operation_key,
    plan_action,
    source_of,
    will_drop,
    work_for,
)

# The origins the creative_versions table accepts (migration creative_generation).
DATABASE_ORIGINS = {"generated", "regenerated", "edited", "instructed", "cropped", "overlay",
                    "repaired", "restored", "recommendation"}
TALL = SIZES["4:5"]
SQUARE = SIZES["1:1"]
COPY = Copy(primary_text="Soft lawn for long summer days.", headline="Summer lawn is here",
            description="Three new prints", hashtags=("#lawn",), cta="SHOP_NOW",
            language="english", tone="warm")
DISCOUNT = Overlay(OverlayKind.DISCOUNT, "20% OFF")


@dataclass(frozen=True)
class V:
    """A stored version, as far as the rules read one."""

    number: int = 1
    id: UUID = field(default_factory=uuid4)
    parent_version_id: UUID | None = None
    width: int | None = TALL[0]
    height: int | None = TALL[1]
    copy: dict[str, Any] | None = None
    overlays: tuple[Overlay, ...] = ()
    crop: Crop | None = None


def context(shown: V, *others: V, kind: ItemKind = ItemKind.VISUAL) -> Context[V]:
    return Context(kind, shown, {v.id: v for v in (shown, *others)}, Objective.SALES)


def refusal(code: str) -> Any:
    return pytest.raises(GenerationRefused, match=f"^{code}$")


# The tables -----------------------------------------------------------------------------------


def test_every_action_has_an_origin_the_database_accepts() -> None:
    assert set(ORIGINS) == set(Action)
    assert set(ORIGINS.values()) <= DATABASE_ORIGINS


def test_every_work_is_described_and_three_are_paid() -> None:
    assert set(WORKS) == set(Work)
    assert {work for work, spec in WORKS.items() if spec.paid} == {
        Work.NEW_VISUAL, Work.EDIT_VISUAL, Work.WRITE_COPY}
    assert PAID_OPERATIONS == {"creative.item_regenerate", "creative.item_edit",
                               "creative.copy_regenerate"}
    assert all(spec.description and spec.done for spec in WORKS.values())
    assert ATTEMPTS == SLOT_ATTEMPTS == 2


@pytest.mark.parametrize(("pair", "work"), list(ROUTES.items()))
def test_an_action_means_one_work_for_a_kind(pair: tuple[Action, ItemKind], work: Work) -> None:
    assert work_for(*pair) is work


@pytest.mark.parametrize(("action", "kind", "code"), [
    (Action.INSTRUCT, ItemKind.COPY, "not_a_visual"),
    (Action.CROP, ItemKind.COPY, "not_a_visual"),
    (Action.OVERLAY, ItemKind.COPY, "not_a_visual"),
    (Action.EDIT, ItemKind.VISUAL, "not_a_text"),
])
def test_an_action_on_the_wrong_kind_of_item_is_refused(action: Action, kind: ItemKind,
                                                        code: str) -> None:
    with refusal(code):
        work_for(action, kind)


def test_only_the_seven_actions_minus_a_recommendation_have_fixed_routes() -> None:
    assert {action for action, _ in ROUTES} == set(Action) - {Action.RECOMMENDATION}


@pytest.mark.parametrize(("recommended", "pair"), list(RECOMMENDED.items()))
def test_a_recommendation_does_the_work_its_kind_names(
        recommended: str, pair: tuple[ItemKind, Work]) -> None:
    kind, work = pair
    other = ItemKind.COPY if kind is ItemKind.VISUAL else ItemKind.VISUAL
    assert work_for(Action.RECOMMENDATION, kind, recommended) is work
    with pytest.raises(GenerationRefused):
        work_for(Action.RECOMMENDATION, other, recommended)


def test_an_unknown_recommendation_kind_is_refused() -> None:
    with refusal("invalid_request") as caught:
        work_for(Action.RECOMMENDATION, ItemKind.VISUAL, "approve")
    assert caught.value.fields == ("kind",)


def test_one_key_names_the_hold_and_the_version_of_a_job() -> None:
    job = uuid4()
    assert operation_key(job) == f"creative.item:{job}"


# Crop -----------------------------------------------------------------------------------------


def test_a_tall_picture_is_cropped_to_a_square_around_the_focus() -> None:
    assert crop_box(*TALL, Crop("1:1")) == (0, 135, 1080, 1215)
    assert crop_box(*TALL, Crop("1:1", 0.5, 0.0)) == (0, 0, 1080, 1080)
    assert crop_box(*TALL, Crop("1:1", 0.5, 1.0)) == (0, 270, 1080, 1350)


def test_a_crop_to_the_ratio_a_picture_has_is_the_whole_picture() -> None:
    assert crop_box(*TALL, Crop("4:5")) is None
    assert crop_box(*SQUARE, Crop("1:1", 0.1, 0.9)) is None
    assert crop_box(*TALL, None) is None


def test_a_square_cannot_be_cropped_to_four_by_five() -> None:
    with refusal("crop_not_possible"):
        crop_box(*SQUARE, Crop("4:5"))


def test_an_unknown_ratio_is_refused() -> None:
    with refusal("invalid_request") as caught:
        crop_of("16:9")
    assert caught.value.fields == ("aspect",)
    with refusal("invalid_request"):
        crop_box(*TALL, Crop("16:9"))


def test_a_focus_point_outside_the_picture_is_moved_inside() -> None:
    assert crop_of("1:1", -3, 7) == Crop("1:1", 0.0, 1.0)
    assert crop_of("1:1", float("nan"), "x") == Crop("1:1", 0.5, 0.5)
    assert crop_of("1:1") == Crop("1:1", 0.5, 0.5)


@given(st.floats(allow_nan=True, allow_infinity=True), st.floats(allow_nan=True,
                                                               allow_infinity=True))
def test_a_crop_window_never_leaves_the_picture(x: float, y: float) -> None:
    box = crop_box(*TALL, crop_of("1:1", x, y))
    assert box is not None
    left, top, right, bottom = box
    assert 0 <= left < right <= TALL[0] and 0 <= top < bottom <= TALL[1]
    assert (right - left, bottom - top) == SQUARE


def test_a_crop_round_trips_through_its_payload() -> None:
    crop = Crop("1:1", 0.25, 0.75)
    assert Crop.from_payload(crop.to_payload()) == crop


# Versions -------------------------------------------------------------------------------------


def test_a_derivative_is_drawn_from_its_clean_parent() -> None:
    clean = V()
    drawn = V(2, parent_version_id=clean.id, overlays=(DISCOUNT,))
    cropped = V(3, parent_version_id=clean.id, crop=Crop("1:1"))
    versions = {v.id: v for v in (clean, drawn, cropped)}
    assert not is_derivative(clean) and is_derivative(drawn) and is_derivative(cropped)
    assert source_of(clean, versions) is clean
    assert source_of(drawn, versions) is clean
    assert source_of(cropped, versions) is clean


def test_a_new_clean_picture_is_its_own_source_whatever_it_replaced() -> None:
    old = V()
    new = V(2, parent_version_id=old.id)
    assert source_of(new, {old.id: old, new.id: new}) is new


def test_a_chain_of_derivatives_is_walked_and_a_broken_one_stops() -> None:
    clean = V()
    first = V(2, parent_version_id=clean.id, overlays=(DISCOUNT,))
    second = V(3, parent_version_id=first.id, overlays=(DISCOUNT,), crop=Crop("1:1"))
    assert source_of(second, {v.id: v for v in (clean, first, second)}) is clean
    orphan = V(4, parent_version_id=uuid4(), overlays=(DISCOUNT,))
    assert source_of(orphan, {orphan.id: orphan}) is orphan
    loop = V(5, overlays=(DISCOUNT,))
    loop = replace(loop, parent_version_id=loop.id)
    assert source_of(loop, {loop.id: loop}) is loop


def test_a_paid_picture_drops_the_overlay_and_the_crop() -> None:
    assert will_drop(V()) == ()
    assert will_drop(V(overlays=(DISCOUNT,))) == ("overlay",)
    assert will_drop(V(overlays=(DISCOUNT,), crop=Crop("1:1"))) == ("overlay", "crop")


def test_an_even_small_change_counts_and_no_change_does_not() -> None:
    assert changed(MIN_CHANGE) and changed(40.0)
    assert not changed(0.0) and not changed(MIN_CHANGE - 0.01)


# Text -----------------------------------------------------------------------------------------


def test_an_instruction_is_tidied_and_kept() -> None:
    assert check_instruction("  make the\tbackground \n darker ") == "make the background darker"


@pytest.mark.parametrize("text", [
    "", "ab", "x" * (MAX_INSTRUCTION + 1), "see www.example.com for the look",
    "use https://example.com/pic", "darker‮ background", None, 7,
])
def test_a_bad_instruction_is_refused(text: Any) -> None:
    with refusal("invalid_instruction"):
        check_instruction(text)


@given(st.text(max_size=400))
def test_an_accepted_instruction_is_always_within_the_limits(text: str) -> None:
    try:
        cleaned = check_instruction(text)
    except GenerationRefused:
        return
    assert 3 <= len(cleaned) <= MAX_INSTRUCTION and cleaned == " ".join(cleaned.split())


def test_a_suggestion_is_cut_to_size_not_refused_for_length() -> None:
    assert len(clean_suggestion("brighter " * 60)) <= MAX_SUGGESTION
    assert clean_suggestion(" Use a  warmer tone ") == "Use a warmer tone"
    for bad in ("", "ok", "visit www.example.com now", None):
        with refusal("invalid_instruction"):
            clean_suggestion(bad)


def test_a_manual_edit_changes_only_the_fields_sent() -> None:
    edited = check_edit(COPY, {"headline": "  New prints are in  "}, Objective.SALES)
    assert edited == replace(COPY, headline="New prints are in")
    assert (edited.language, edited.tone) == (COPY.language, COPY.tone)


def test_a_manual_edit_can_change_hashtags_and_the_call_to_action() -> None:
    edited = check_edit(COPY, {"hashtags": ["#eid", "#lawn"], "cta": "ORDER_NOW"},
                        Objective.SALES)
    assert (edited.hashtags, edited.cta) == (("#eid", "#lawn"), "ORDER_NOW")


def test_an_edit_equal_to_the_current_text_changes_nothing() -> None:
    with refusal("nothing_to_change"):
        check_edit(COPY, {"headline": COPY.headline, "primary_text": None}, Objective.SALES)
    with refusal("nothing_to_change"):
        check_edit(COPY, {}, Objective.SALES)


def test_a_manual_edit_that_breaks_the_feed_rules_returns_every_finding() -> None:
    with refusal("invalid_edit") as caught:
        check_edit(COPY, {"headline": "x" * 41, "primary_text": "Buy at www.shop.com",
                          "hashtags": ["#a", "#b", "#c", "#d", "#e", "#f"],
                          "cta": "LEARN_MORE"}, Objective.SALES)
    assert set(caught.value.findings) == {
        Finding("headline", "too_long"), Finding("primary_text", "link"),
        Finding("hashtags", "too_many"), Finding("cta", "not_allowed")}


def test_a_manual_edit_in_the_wrong_script_is_refused_not_repaired() -> None:
    with refusal("invalid_edit") as caught:
        check_edit(COPY, {"primary_text": "گرمیوں کے لیے نرم لان", "headline": "نیا لان",
                          "description": "تین نئے پرنٹ"}, Objective.SALES)
    assert caught.value.findings == (Finding("language", "wrong_script"),)


# Whether an action may start --------------------------------------------------------------------


def facts(**changes: Any) -> ItemFacts:
    item = Item(id=uuid4(), kind=ItemKind.VISUAL, slot=0, treatment=None,
                status=changes.pop("status", ItemStatus.READY), attempts=1, failure_code=None,
                current_version_id=uuid4())
    base = ItemFacts(SetStatus.COMPLETE, item, 2, False, 2)
    return replace(base, **changes)


def test_a_ready_item_of_a_delivered_set_can_be_worked_on() -> None:
    check_item(facts(), 2)
    check_item(facts(set_status=SetStatus.PARTIAL, versions=MAX_VERSIONS - 1), 2)


@pytest.mark.parametrize(("changes", "code"), [
    ({"set_status": SetStatus.RUNNING}, "generation_in_progress"),
    ({"set_status": SetStatus.STALE}, "set_stale"),
    ({"set_status": SetStatus.FAILED}, "set_not_delivered"),
    ({"status": ItemStatus.FAILED}, "item_not_ready"),
    ({"status": ItemStatus.BLOCKED}, "item_not_ready"),
    ({"shown_number": None}, "item_not_ready"),
    ({"shown_number": 3}, "stale_version"),
    ({"running": True}, "item_in_progress"),
    ({"versions": MAX_VERSIONS}, "too_many_versions"),
])
def test_an_item_that_cannot_be_worked_on_is_refused(changes: dict[str, Any],
                                                     code: str) -> None:
    with refusal(code):
        check_item(facts(**changes), 2)


def test_a_stale_view_is_reported_before_a_running_action() -> None:
    with refusal("stale_version"):
        check_item(facts(shown_number=3, running=True), 2)


# Planning a request ---------------------------------------------------------------------------


def test_a_new_visual_is_paid_clean_and_says_what_it_drops() -> None:
    shown = V(2, overlays=(DISCOUNT,), crop=Crop("1:1"))
    planned = plan_action(Action.REGENERATE, {}, context(shown))
    assert (planned.work, planned.origin, planned.params) == (Work.NEW_VISUAL, "regenerated", {})
    assert planned.spec.operation == "creative.item_regenerate"
    assert planned.dropped == ("overlay", "crop")


def test_a_new_text_may_carry_a_tone_and_a_visual_may_not() -> None:
    text = V(copy=COPY.to_document(), width=None, height=None)
    planned = plan_action(Action.REGENERATE, {"tone": "bold"}, context(text, kind=ItemKind.COPY))
    assert (planned.work, planned.params, planned.dropped) == (
        Work.WRITE_COPY, {"tone": "bold"}, ())
    assert planned.spec.operation == "creative.copy_regenerate"
    for args, ctx in (({"tone": "loud"}, context(text, kind=ItemKind.COPY)),
                      ({"tone": "bold"}, context(V()))):
        with refusal("invalid_request") as caught:
            plan_action(Action.REGENERATE, args, ctx)
        assert caught.value.fields == ("tone",)


def test_a_new_text_may_carry_the_members_own_words() -> None:
    text = context(V(copy=COPY.to_document(), width=None, height=None), kind=ItemKind.COPY)
    words = "Sell a product.  Hand-finished zari " + "x" * 300
    planned = plan_action(Action.REGENERATE, {"tone": "bold", "guidance": words}, text)
    # Stored where a reviewer's suggestion is, so the worker handles both the same way.
    assert planned.params == {"tone": "bold", "text": words.replace("  ", " ")}
    for guidance, ctx in (("See https://shop.example.com", text), ("x" * 601, text), ("  ", text),
                          ("Hand-finished zari", context(V()))):
        with refusal("invalid_request") as caught:
            plan_action(Action.REGENERATE, {"guidance": guidance}, ctx)
        assert caught.value.fields == ("guidance",)


def test_an_instruction_edit_stores_the_cleaned_instruction() -> None:
    planned = plan_action(Action.INSTRUCT, {"instruction": " darker  background "},
                          context(V(overlays=(DISCOUNT,))))
    assert (planned.work, planned.origin) == (Work.EDIT_VISUAL, "instructed")
    assert planned.params == {"instruction": "darker background"}
    assert planned.dropped == ("overlay",)
    with refusal("invalid_instruction"):
        plan_action(Action.INSTRUCT, {}, context(V()))


def test_the_kind_of_item_is_checked_before_the_fields() -> None:
    text = V(copy=COPY.to_document())
    with refusal("not_a_visual"):
        plan_action(Action.INSTRUCT, {"instruction": ""}, context(text, kind=ItemKind.COPY))


def test_an_accepted_recommendation_keeps_its_kind_text_and_review() -> None:
    review = uuid4()
    planned = plan_action(Action.RECOMMENDATION,
                          {"kind": "instruct", "text": "Use a plain background",
                           "review_id": review}, context(V()))
    assert (planned.work, planned.origin) == (Work.EDIT_VISUAL, "recommendation")
    assert planned.params == {"kind": "instruct", "text": "Use a plain background",
                              "review_id": str(review)}


def test_a_crop_is_free_keeps_overlays_and_stores_the_window() -> None:
    clean = V()
    shown = V(2, parent_version_id=clean.id, overlays=(DISCOUNT,))
    planned = plan_action(Action.CROP, {"aspect": "1:1", "focus_y": 0.2}, context(shown, clean))
    assert (planned.work, planned.origin, planned.dropped) == (Work.CROP, "cropped", ())
    assert planned.params == {"crop": {"aspect": "1:1", "x": 0.5, "y": 0.2}}
    assert not planned.spec.paid


def test_a_crop_to_the_window_already_shown_changes_nothing() -> None:
    clean = V()
    shown = V(2, parent_version_id=clean.id, crop=Crop("1:1", 0.5, 0.0))
    with refusal("nothing_to_change"):
        # Another focus point that lands on the same window.
        plan_action(Action.CROP, {"aspect": "1:1", "focus_y": 0.1}, context(shown, clean))
    with refusal("nothing_to_change"):
        plan_action(Action.CROP, {"aspect": "4:5"}, context(clean))


def test_a_crop_back_to_the_full_picture_removes_the_crop() -> None:
    clean = V()
    shown = V(2, parent_version_id=clean.id, crop=Crop("1:1"))
    planned = plan_action(Action.CROP, {"aspect": "4:5"}, context(shown, clean))
    assert planned.params == {"crop": None}


def test_a_square_source_cannot_be_cropped_taller() -> None:
    with refusal("crop_not_possible"):
        plan_action(Action.CROP, {"aspect": "4:5"}, context(V(width=1080, height=1080)))


def test_an_overlay_is_built_with_the_objectives_call_to_action() -> None:
    planned = plan_action(Action.OVERLAY, {"kind": "cta"}, context(V()))
    assert (planned.work, planned.origin) == (Work.OVERLAY, "overlay")
    assert planned.params == {"overlay": {"kind": "cta", "text": "Shop Now"}}
    with refusal("invalid_overlay") as caught:
        plan_action(Action.OVERLAY, {"kind": "discount", "percent": 0}, context(V()))
    assert caught.value.fields == ("percent",)


def test_text_on_a_picture_is_placed_and_taken_off_again() -> None:
    words = {"kind": "message", "text": "The winter edit", "spot": "centre"}
    planned = plan_action(Action.OVERLAY, words, context(V()))
    assert planned.params == {"overlay": words}
    shown = V(overlays=(Overlay(OverlayKind.MESSAGE, "The winter edit", Spot.CENTRE),))
    with refusal("nothing_to_change"):
        plan_action(Action.OVERLAY, words, context(shown))
    assert plan_action(Action.OVERLAY, {"kind": "none"}, context(shown)).params == {
        "overlay": None}
    with refusal("nothing_to_change"):
        plan_action(Action.OVERLAY, {"kind": "none"}, context(V()))


def test_a_restore_names_an_earlier_version_of_the_same_item() -> None:
    old, shown = V(), V(2)
    planned = plan_action(Action.RESTORE, {"version_id": old.id}, context(shown, old))
    assert (planned.work, planned.origin) == (Work.RESTORE, "restored")
    assert planned.params == {"version_id": str(old.id)}
    with refusal("already_current"):
        plan_action(Action.RESTORE, {"version_id": shown.id}, context(shown, old))
    for missing in (uuid4(), None, str(old.id)):
        with refusal("not_found"):
            plan_action(Action.RESTORE, {"version_id": missing}, context(shown, old))


def test_a_manual_edit_is_planned_as_the_whole_checked_text() -> None:
    shown = V(copy=COPY.to_document())
    planned = plan_action(Action.EDIT, {"headline": "New prints are in"},
                          context(shown, kind=ItemKind.COPY))
    assert (planned.work, planned.origin, planned.spec.paid) == (Work.EDIT_COPY, "edited", False)
    assert planned.params == {"copy": replace(COPY, headline="New prints are in").to_document()}
