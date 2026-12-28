"""Review rules (FR-069 to FR-075, D44): the reviewer's answer is read strictly, and the score,
the one recommendation and our own checks are decided in code. When a review may be asked for
and retried is in ``test_review_queue_rules.py``."""

from dataclasses import replace
from typing import Any
from uuid import uuid4

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import CTAS, Copy, Finding
from adaura.domain.creative.generation import ItemKind
from adaura.domain.creative.overlays import Overlay, OverlayKind
from adaura.domain.creative.review import (
    ELEMENTS,
    FORMAT_CAP,
    LANGUAGE_CAP,
    LIMITS,
    MAX_EXPLANATION,
    MAX_FLAGS,
    MAX_NOTE,
    MAX_RECOMMENDATION,
    META_POLICY_V1,
    NUMBER_CAP,
    POLICY_CHECKLIST,
    POLICY_LABEL,
    RISKY_PHRASES,
    RUBRIC,
    WEIGHTS,
    WRONG_PICTURE,
    Aspect,
    Checks,
    Criterion,
    PolicyFlag,
    ReviewInvalid,
    answer_from,
    aspects_of,
    assess,
    compatibility,
    own_checks,
    points,
    prioritized,
    read_answer,
    read_flags,
    recommendation,
    risky_flags,
    score,
    unverified_numbers,
)

VISUAL, COPY = ItemKind.VISUAL, ItemKind.COPY
KINDS = (VISUAL, COPY)


def raw(kind: ItemKind, scores: dict[str, int] | None = None, **changes: Any) -> dict[str, Any]:
    """A usable answer for ``kind`` with every sub-score 8 unless ``scores`` says otherwise."""
    answer: dict[str, Any] = {
        "criteria": {c.value: {"score": (scores or {}).get(c.value, 8),
                               "suggestion": f"Improve the {c.value.replace('_', ' ')}."}
                     for c in WEIGHTS[kind]},
        "explanation": "Fits the plan and the brand, with a clear subject.",
        "language": "match",
        "tone": "match",
        "suitability": {"suitable": True, "note": "Reads well in Feed."},
        "policy_flags": [],
    }
    if kind is VISUAL:
        answer["visual_style"] = "match"
    answer.update(changes)
    return answer


def judged(kind: ItemKind, scores: dict[str, int] | None = None, **changes: Any) -> Any:
    return read_answer(raw(kind, scores, **changes), kind)


ASPECTS = aspects_of(VISUAL, product=True, person=True)


def compared(scores: dict[str, int] | None = None, /, **levels: str) -> Any:
    """A visual compared with both real photos: every aspect the same unless ``levels`` says."""
    comparison = {aspect.value: {"seen": "Emerald green.", "expected": "Emerald green.",
                                 "level": levels.get(aspect.value, "none")}
                  for aspect in ASPECTS}
    return read_answer(raw(VISUAL, scores, comparison=comparison), VISUAL, ASPECTS)


# The table -----------------------------------------------------------------------------------


def test_the_weights_of_each_kind_add_up_and_garment_fidelity_weighs_most_on_a_visual() -> None:
    for kind in KINDS:
        assert sum(WEIGHTS[kind].values()) == 100
    visual = WEIGHTS[VISUAL]
    assert max(visual, key=lambda c: visual[c]) is Criterion.GARMENT_FIDELITY
    assert next(iter(visual)) is Criterion.GARMENT_FIDELITY  # it also wins a tie (LI-3)
    assert Criterion.GARMENT_FIDELITY not in WEIGHTS[COPY]


def test_every_risky_phrase_belongs_to_a_rule_of_the_checklist() -> None:
    assert set(RISKY_PHRASES) <= set(META_POLICY_V1)
    assert POLICY_CHECKLIST == "meta_policy.v1" and "not Meta's review decision" in POLICY_LABEL


# Reading the answer ----------------------------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
def test_a_usable_answer_is_read_whole(kind: ItemKind) -> None:
    answer = judged(kind)
    assert set(answer.criteria) == set(WEIGHTS[kind])
    assert all(j.score == 8 and j.suggestion.startswith("Improve") for j in
               answer.criteria.values())
    assert (answer.language, answer.tone, answer.suitable) == ("match", "match", True)
    assert answer.visual_style == ("match" if kind is VISUAL else None)
    assert answer.flags == ()


@pytest.mark.parametrize(("change", "reason"), [
    ({"criteria": None}, "criteria_mismatch"),
    ({"explanation": None}, "explanation_missing"),
    ({"explanation": "  "}, "explanation_missing"),
    ({"explanation": "See www.example.com for more"}, "explanation_unsafe"),
    ({"explanation": "Hidden​ text here"}, "explanation_unsafe"),
    ({"language": "maybe"}, "language_invalid"),
    ({"tone": None}, "tone_invalid"),
    ({"visual_style": "unclear"}, "visual_style_invalid"),
    ({"suitability": None}, "suitability_invalid"),
    ({"suitability": {"suitable": "yes"}}, "suitability_invalid"),
    ({"suitability": {"suitable": True, "note": 7}}, "note_missing"),
    ({"suitability": {"suitable": True, "note": "Go to https://x.example"}}, "note_unsafe"),
])
def test_an_answer_that_cannot_be_trusted_is_refused(change: dict[str, Any],
                                                     reason: str) -> None:
    with pytest.raises(ReviewInvalid) as refused:
        read_answer(raw(VISUAL, **change), VISUAL)
    assert refused.value.reason == reason


@pytest.mark.parametrize("bad", [0, 11, -3, 7.5, "8", None, True])
def test_a_sub_score_is_a_whole_number_from_one_to_ten(bad: Any) -> None:
    answer = raw(COPY)
    answer["criteria"]["clarity"]["score"] = bad
    with pytest.raises(ReviewInvalid, match="score_out_of_range"):
        read_answer(answer, COPY)


def test_a_missing_an_extra_or_a_wrong_kinds_criterion_is_refused() -> None:
    missing = raw(COPY)
    del missing["criteria"]["clarity"]
    extra = raw(COPY)
    extra["criteria"]["overall"] = {"score": 10, "suggestion": "Nothing to change."}
    for answer, kind in ((missing, COPY), (extra, COPY), (raw(VISUAL), COPY), (raw(COPY), VISUAL),
                         ("not an object", COPY), ([], VISUAL)):
        with pytest.raises(ReviewInvalid):
            read_answer(answer, kind)


def test_a_suggestion_is_needed_for_every_criterion_and_is_cut_to_size() -> None:
    empty = raw(COPY)
    empty["criteria"]["plan_fit"]["suggestion"] = " "
    with pytest.raises(ReviewInvalid, match="suggestion_missing"):
        read_answer(empty, COPY)
    linked = raw(COPY)
    linked["criteria"]["plan_fit"]["suggestion"] = "Copy the text from shop.example.com"
    with pytest.raises(ReviewInvalid, match="suggestion_unsafe"):
        read_answer(linked, COPY)
    long = raw(COPY, explanation="word " * 200)
    long["criteria"]["plan_fit"]["suggestion"] = "Name the offer.   " + "x" * 400
    answer = read_answer(long, COPY)
    assert len(answer.explanation) <= MAX_EXPLANATION
    suggestion = answer.criteria[Criterion.PLAN_FIT].suggestion
    assert len(suggestion) == MAX_RECOMMENDATION and suggestion.startswith("Name the offer. x")


def test_a_note_is_optional_and_a_text_item_has_no_visual_style() -> None:
    answer = judged(COPY, suitability={"suitable": False}, visual_style="mismatch")
    assert (answer.suitable, answer.suitability_note, answer.visual_style) == (False, "", None)
    assert len(judged(COPY, suitability={"suitable": True, "note": "n" * 400})
               .suitability_note) == MAX_NOTE


# The comparison with the real photos (D60) ------------------------------------------------------


def test_what_is_compared_follows_from_the_photos_there_are() -> None:
    assert set(ASPECTS) == set(Aspect) == set(LIMITS)
    assert aspects_of(VISUAL, product=False, person=False) == (
        Aspect.SETTING, Aspect.WRITING, Aspect.REALISM)
    product_only = aspects_of(VISUAL, product=True, person=False)
    assert Aspect.GARMENT_COLOUR in product_only and Aspect.FACE not in product_only
    assert aspects_of(COPY, product=True, person=True) == ()


@pytest.mark.parametrize(("aspect", "criterion"), LIMITS.items())
@pytest.mark.parametrize(("level", "left"), [("none", 10), ("small", 8), ("clear", 4)])
def test_a_difference_limits_the_criterion_it_belongs_to(
        aspect: Aspect, criterion: Criterion, level: str, left: int) -> None:
    """A real model gave 10 for the garment in the same answer in which it named another
    person: the limit is ours, not its."""
    answer = compared(dict.fromkeys((c.value for c in WEIGHTS[VISUAL]), 10),
                      **{aspect.value: level})
    assert points(answer, criterion) == left
    assert all(points(answer, other) == 10 for other in WEIGHTS[VISUAL] if other != criterion)


def test_several_small_differences_count_more_than_one_and_a_low_score_stays() -> None:
    small = compared(garment_colour="small", face="small")
    assert points(small, Criterion.GARMENT_FIDELITY) == 7
    assert points(compared({"garment_fidelity": 2}, face="small"),
                  Criterion.GARMENT_FIDELITY) == 2


@pytest.mark.parametrize(("aspect", "highest"), [
    ("garment_colour", 4), ("garment_pieces", 4), ("face", 4), ("skin_tone", 4), ("setting", 4),
    ("writing", 6), ("realism", 6)])
def test_a_clear_difference_never_ends_in_a_good_score(aspect: str, highest: int) -> None:
    tens = dict.fromkeys((c.value for c in WEIGHTS[VISUAL]), 10)
    assert score(compared(tens), VISUAL, Checks()) == 10
    assert score(compared(tens, **{aspect: "clear"}), VISUAL, Checks()) == highest


@pytest.mark.parametrize(("aspect", "action", "words"), [
    ("garment_shape", "regenerate", "length or cut"), ("skin_tone", "regenerate", "skin tone"),
    ("setting", "instruct", "occasion and place"), ("realism", "instruct", "hands"),
    ("writing", "instruct", "letters")])
def test_the_advice_for_a_clear_difference_is_ours(aspect: str, action: str,
                                                   words: str) -> None:
    kind, text = recommendation(compared(None, **{aspect: "clear"}), VISUAL)
    assert kind == action and words in text and len(text) <= MAX_RECOMMENDATION


@pytest.mark.parametrize("bad", [
    None, [], {}, {"face": {"level": "none"}},
    {**{a.value: {"level": "none"} for a in ASPECTS}, "mood": {"level": "none"}},
])
def test_a_comparison_names_exactly_the_aspects_asked_for(bad: Any) -> None:
    with pytest.raises(ReviewInvalid, match="comparison_mismatch"):
        read_answer(raw(VISUAL, comparison=bad), VISUAL, ASPECTS)


def test_a_level_we_do_not_know_is_refused() -> None:
    entries: dict[str, Any] = {a.value: {"seen": "", "expected": "", "level": "none"}
                               for a in ASPECTS}
    for wrong in ({"level": "huge"}, {}, "clear"):
        with pytest.raises(ReviewInvalid, match="comparison_invalid"):
            read_answer(raw(VISUAL, comparison={**entries, "face": wrong}), VISUAL, ASPECTS)


# Policy flags ----------------------------------------------------------------------------------


def test_flags_keep_only_listed_rules_and_elements_the_item_has() -> None:
    flags = read_flags([
        {"rule": "guaranteed_results", "element": "headline", "concern": "Promises a result."},
        {"rule": "made_up_rule", "element": "headline", "concern": "Not on the list."},
        {"rule": "profanity", "element": "image", "concern": "A text has no image."},
        {"rule": "profanity", "element": "cta", "concern": "See www.example.com"},
        {"rule": "profanity", "element": "cta", "concern": ""},
        {"rule": "guaranteed_results", "element": "headline", "concern": "Said twice."},
        "not a flag", None,
    ], COPY)
    assert flags == (PolicyFlag("guaranteed_results", "headline", "Promises a result."),)
    assert read_flags(None, COPY) == () and read_flags("flags", VISUAL) == ()
    assert flags[0].to_payload() == {"rule": "guaranteed_results", "element": "headline",
                                     "concern": "Promises a result.", "source": "reviewer"}


def test_at_most_five_flags_are_kept() -> None:
    many = [{"rule": rule, "element": element, "concern": "A concern about this."}
            for rule in META_POLICY_V1 for element in ELEMENTS[COPY]]
    assert len(read_flags(many, COPY)) == MAX_FLAGS
    assert len(judged(COPY, policy_flags=many).flags) == MAX_FLAGS


def test_our_own_code_flags_the_listed_phrases_by_element() -> None:
    flags = risky_flags({"headline": "Results GUARANTEED today",
                         "primary_text": "A warm shawl for cold evenings",
                         "description": "A miracle   fabric", "image": "guaranteed"}, COPY)
    assert [(f.rule, f.element, f.source) for f in flags] == [
        ("guaranteed_results", "headline", "check"), ("misleading_claims", "description", "check")]
    assert flags[0].concern == META_POLICY_V1["guaranteed_results"]
    # Whole words only: a longer word that contains a phrase is not flagged.
    assert risky_flags({"overlay": "Unshocking news, guaranteedly"}, VISUAL) == ()
    assert [f.rule for f in risky_flags({"overlay": "Shocking sale"}, VISUAL)] == [
        "sensational_content"]


# Unverified numbers (LI-4) ---------------------------------------------------------------------


def test_a_number_the_business_never_gave_is_reported_once() -> None:
    known = ["Lawn suit, 3 pieces, Rs 4,500", "Eid sale: 20% off until 2026-03-20"]
    assert unverified_numbers("3 piece lawn for Rs. 4500, 20% off", known) == ()
    assert unverified_numbers("Now 50% off, only 2,999! 50% off.", known) == ("50", "2999")
    assert unverified_numbers("Soft lawn for warm days", known) == ()
    assert unverified_numbers("Save 20.50 today", ["20.5 off"]) == ()
    assert unverified_numbers("Only 10 left", []) == ("10",)


def test_a_number_the_business_wrote_as_a_word_is_known() -> None:
    known = ["Three-piece lawn suit"]
    assert unverified_numbers("3-Piece Embroidered Lawn Suit", known) == ()
    assert unverified_numbers("2 pieces, 30% off", known) == ("2", "30")
    assert unverified_numbers("1 day left", ["Someone and everyone"]) == ("1",)


def test_urdu_and_arabic_digits_are_the_same_numbers() -> None:
    assert unverified_numbers("۲۰٪ رعایت", ["20% off"]) == ()
    assert unverified_numbers("٥٠٪ رعایت", ["20% off"]) == ("50",)


# Score -----------------------------------------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
def test_equal_sub_scores_give_that_score(kind: ItemKind) -> None:
    for value in range(1, 11):
        scores = {c.value: value for c in WEIGHTS[kind]}
        assert score(judged(kind, scores), kind, Checks()) == value


def test_the_score_is_the_weighted_sub_scores_rounded_halves_up() -> None:
    # 10*35 + 4*25 + 8*20 + 6*10 + 6*10 = 730 -> 7.3 -> 7
    visual = judged(VISUAL, {"garment_fidelity": 10, "brand_fit": 4, "plan_fit": 8,
                             "format_fit": 6, "clarity": 6})
    assert score(visual, VISUAL, Checks()) == 7
    # 9*30 + 8*30 + 8*25 + 9*15 = 845 -> 8.45 -> 8;  9*30 + 9*30 + 8*25 + 8*15 = 860 -> 9
    assert score(judged(COPY, {"brand_fit": 9, "format_fit": 9}), COPY, Checks()) == 8
    assert score(judged(COPY, {"brand_fit": 9, "plan_fit": 9}), COPY, Checks()) == 9
    assert score(judged(COPY, {"brand_fit": 7, "plan_fit": 7, "clarity": 8, "format_fit": 9}),
                 COPY, Checks()) == 8  # 755
    assert score(judged(COPY, {"brand_fit": 5, "plan_fit": 10}), COPY, Checks()) == 8  # 770
    assert score(judged(COPY, {"brand_fit": 7, "plan_fit": 8, "clarity": 7, "format_fit": 8}),
                 COPY, Checks()) == 7  # 745


def test_our_caps_apply_whatever_the_reviewer_said() -> None:
    best = {c.value: 10 for c in WEIGHTS[COPY]}
    perfect = judged(COPY, best)
    assert score(perfect, COPY, Checks()) == 10
    assert score(perfect, COPY, Checks(wrong_script=True)) == LANGUAGE_CAP
    assert score(judged(COPY, best, language="mismatch"), COPY, Checks()) == LANGUAGE_CAP
    assert score(perfect, COPY, Checks(unverified=("50",))) == NUMBER_CAP
    assert score(perfect, COPY, Checks(wrong_script=True, unverified=("50",))) == LANGUAGE_CAP
    # A cap never raises a low score.
    worst = judged(COPY, {c.value: 2 for c in WEIGHTS[COPY]})
    assert score(worst, COPY, Checks(wrong_script=True, unverified=("50",))) == 2


@pytest.mark.parametrize("wrong", ["garment_fidelity", "plan_fit"])
@pytest.mark.parametrize("value", range(1, 11))
def test_a_beautiful_picture_of_the_wrong_thing_scores_no_higher_than_that(
        wrong: str, value: int) -> None:
    """Another garment, or the decoration of another festival."""
    found = score(judged(VISUAL, {**{c.value: 10 for c in WEIGHTS[VISUAL]}, wrong: value}),
                  VISUAL, Checks())
    assert found == value if value <= WRONG_PICTURE else found > WRONG_PICTURE


def test_a_format_problem_we_found_limits_the_format_sub_score() -> None:
    best = judged(VISUAL, {c.value: 10 for c in WEIGHTS[VISUAL]})
    # 10 * 90 + FORMAT_CAP * 10
    limited = (900 + FORMAT_CAP * 10 + 50) // 100
    assert score(best, VISUAL, Checks(coverage=0.21)) == limited
    assert score(best, VISUAL, Checks(format_findings=(Finding("image", "ratio"),))) == limited
    assert score(best, VISUAL, Checks(coverage=0.20)) == 10
    low = judged(VISUAL, {"format_fit": 3})
    assert score(low, VISUAL, Checks(coverage=0.5)) == score(low, VISUAL, Checks())


sub_scores = st.integers(min_value=1, max_value=10)
checks = st.builds(
    Checks, wrong_script=st.booleans(),
    unverified=st.lists(st.sampled_from(["5", "50", "999"]), max_size=2).map(tuple),
    coverage=st.floats(min_value=0, max_value=1))


@given(kind=st.sampled_from(KINDS), values=st.lists(sub_scores, min_size=5, max_size=5),
       found=checks)
def test_a_score_is_always_from_one_to_ten_and_repeatable(kind: ItemKind, values: list[int],
                                                          found: Checks) -> None:
    scores = dict(zip((c.value for c in WEIGHTS[kind]), values, strict=False))
    answer = judged(kind, scores)
    result = score(answer, kind, found)
    assert 1 <= result <= 10 and result == score(answer, kind, found)
    assert result <= max(scores.values())
    review = assess(answer, kind, found)
    assert review.score == result and review.recommendation_text


# Recommendation (FR-075) -----------------------------------------------------------------------


def test_the_recommendation_is_the_suggestion_of_the_lowest_sub_score() -> None:
    assert recommendation(judged(VISUAL, {"plan_fit": 3}), VISUAL) == (
        "instruct", "Improve the plan fit.")
    assert recommendation(judged(VISUAL, {"garment_fidelity": 3, "clarity": 4}), VISUAL) == (
        "regenerate", "Improve the garment fidelity.")
    assert recommendation(judged(COPY, {"clarity": 2}), COPY) == (
        "rewrite", "Improve the clarity.")


def test_a_tie_follows_the_fixed_order_and_a_perfect_item_still_gets_one() -> None:
    # Garment fidelity is first on a visual, brand fit on a text.
    assert recommendation(judged(VISUAL, {c.value: 10 for c in WEIGHTS[VISUAL]}), VISUAL) == (
        "regenerate", "Improve the garment fidelity.")
    assert recommendation(judged(VISUAL, {"brand_fit": 5, "clarity": 5}), VISUAL) == (
        "instruct", "Improve the brand fit.")
    assert recommendation(judged(COPY, {c.value: 10 for c in WEIGHTS[COPY]}), COPY) == (
        "rewrite", "Improve the brand fit.")


def test_of_several_reviews_exactly_one_is_first() -> None:
    first, second, third, fourth = uuid4(), uuid4(), uuid4(), uuid4()
    assert prioritized([]) is None
    assert prioritized([(first, COPY, 1, 7), (second, VISUAL, 2, 9)]) == first
    # A tie goes to the visual, then to the lower slot.
    assert prioritized([(first, COPY, 1, 6), (second, VISUAL, 3, 6), (third, VISUAL, 2, 6),
                        (fourth, VISUAL, 1, 8)]) == third
    same = [(first, VISUAL, 1, 5), (second, VISUAL, 1, 5)]
    assert prioritized(same) == prioritized(list(reversed(same)))


# The stored review -----------------------------------------------------------------------------


def test_a_review_holds_the_score_one_recommendation_and_every_finding() -> None:
    flag = {"rule": "third_party_brand", "element": "image", "concern": "A logo on the bag."}
    answer = judged(VISUAL, {"brand_fit": 4}, tone="mismatch", visual_style="mismatch",
                    policy_flags=[flag], suitability={"suitable": False, "note": "Too dark."})
    review = assess(answer, VISUAL, Checks(
        coverage=0.3, risky=risky_flags({"overlay": "Guaranteed"}, VISUAL)))
    assert 1 <= review.score <= 10
    assert (review.recommendation_kind, review.recommendation_text) == (
        "instruct", "Improve the brand fit.")
    assert review.criteria["rubric"] == RUBRIC and review.criteria["language"] == "match"
    assert review.criteria["scores"]["brand_fit"] == {
        "score": 4, "suggestion": "Improve the brand fit."}
    assert review.brand_findings == {"language": "match", "tone": "mismatch",
                                     "visual_style": "mismatch"}
    assert review.channel_findings == {
        "suitability": {"suitable": False, "note": "Too dark."},
        "compatibility": {"status": "warning", "findings": [], "overlay_coverage": 0.3}}
    # Our own flag comes first, then the reviewer's.
    assert [(f.rule, f.element, f.source) for f in review.policy_flags] == [
        ("guaranteed_results", "overlay", "check"), ("third_party_brand", "image", "reviewer")]
    assert review.policy_checklist == POLICY_CHECKLIST and review.policy_label == POLICY_LABEL


def test_our_checks_show_in_the_findings_of_a_text() -> None:
    review = assess(judged(COPY, {c.value: 10 for c in WEIGHTS[COPY]}), COPY, Checks(
        wrong_script=True, unverified=("50",),
        format_findings=(Finding("headline", "too_long"),)))
    assert review.score == LANGUAGE_CAP
    assert review.brand_findings == {"language": "mismatch", "tone": "match",
                                     "unverified_numbers": ["50"]}
    assert review.criteria["language"] == "match"  # the reviewer's own judgement is kept
    assert review.channel_findings["compatibility"] == {
        "status": "blocked", "findings": [{"field": "headline", "code": "too_long"}],
        "overlay_coverage": 0.0}
    assert compatibility(Checks())["status"] == "compatible"


def test_one_flag_per_rule_and_element_and_never_more_than_five() -> None:
    same = {"rule": "guaranteed_results", "element": "headline", "concern": "Promises a result."}
    others = [{"rule": rule, "element": "primary_text", "concern": "A concern about this."}
              for rule in META_POLICY_V1]
    review = assess(judged(COPY, policy_flags=[same, *others]), COPY, Checks(
        risky=risky_flags({"headline": "Guaranteed"}, COPY)))
    assert len(review.policy_flags) == MAX_FLAGS
    assert review.policy_flags[0].source == "check"
    assert len({(f.rule, f.element) for f in review.policy_flags}) == MAX_FLAGS


def test_a_crop_or_an_overlay_is_judged_again_from_the_stored_answer() -> None:
    flag = {"rule": "third_party_brand", "element": "image", "concern": "A logo on the bag."}
    answer = replace(compared({"format_fit": 9, "clarity": 6}, setting="small"),
                     language="mismatch", flags=read_flags([flag], VISUAL))
    first = assess(answer, VISUAL, Checks(risky=risky_flags({"overlay": "Guaranteed"}, VISUAL)))
    stored = {"criteria": first.criteria, "brand_findings": first.brand_findings,
              "channel_findings": first.channel_findings, "explanation": first.explanation,
              "policy_flags": [f.to_payload() for f in first.policy_flags]}
    again = answer_from(stored, VISUAL)
    # The reviewer's part comes back exactly; our own flag is left to the new checks.
    assert again == answer
    clean = assess(again, VISUAL, Checks())
    assert [f.source for f in clean.policy_flags] == ["reviewer"]
    assert clean.score == first.score == LANGUAGE_CAP
    covered = assess(answer_from(stored, VISUAL), VISUAL, Checks(coverage=0.4))
    assert covered.channel_findings["compatibility"]["status"] == "warning"
    assert (covered.recommendation_kind, covered.recommendation_text) == (
        first.recommendation_kind, first.recommendation_text)


def test_a_script_mismatch_of_ours_is_not_remembered_for_the_next_version() -> None:
    first = assess(judged(COPY), COPY, Checks(wrong_script=True))
    stored = {"criteria": first.criteria, "brand_findings": first.brand_findings,
              "channel_findings": first.channel_findings, "explanation": first.explanation,
              "policy_flags": []}
    assert first.brand_findings["language"] == "mismatch"
    assert assess(answer_from(stored, COPY), COPY, Checks()).brand_findings["language"] == "match"


def test_a_review_from_before_the_comparison_is_not_reused() -> None:
    first = assess(judged(VISUAL), VISUAL, Checks())
    old = {name: value for name, value in first.criteria.items() if name != "comparison"}
    stored = {"criteria": old, "brand_findings": first.brand_findings,
              "channel_findings": first.channel_findings, "explanation": first.explanation,
              "policy_flags": []}
    with pytest.raises(KeyError):
        answer_from(stored, VISUAL)


# Our own checks of one version -------------------------------------------------------------------

OBJECTIVE = next(iter(Objective))


def text(**changes: Any) -> Copy:
    fields: dict[str, Any] = {
        "primary_text": "Soft lawn for long summer days.", "headline": "The summer edit",
        "description": "New in store", "hashtags": ("#lawn",), "cta": CTAS[OBJECTIVE][0],
        "language": "english", "tone": "warm"}
    return Copy(**{**fields, **changes})


def test_a_text_is_checked_for_numbers_script_and_listed_phrases() -> None:
    copy = text(primary_text="Guaranteed 40% off all lawn.", headline="Only 2999")
    checks = own_checks(COPY, "english", OBJECTIVE, copy=copy,
                        known=("Lawn suits from 2999",))
    assert checks.unverified == ("40",)  # 2999 is the business's own number
    assert not checks.wrong_script
    assert [(flag.rule, flag.element) for flag in checks.risky] == [
        ("guaranteed_results", "primary_text")]
    assert not checks.format_findings
    assert own_checks(COPY, "urdu", OBJECTIVE, copy=copy).wrong_script


def test_a_clean_text_has_nothing_to_report() -> None:
    checks = own_checks(COPY, "english", OBJECTIVE, copy=text())
    assert checks.unverified == () and checks.risky == () and not checks.wrong_script
    assert compatibility(checks)["overlay_coverage"] == 0


def test_a_picture_is_checked_by_its_size_and_the_words_drawn_on_it() -> None:
    overlays = (Overlay(OverlayKind.DISCOUNT, "70% off"),
                Overlay(OverlayKind.LIMITED_OFFER, "Guaranteed results"))
    checks = own_checks(VISUAL, "english", OBJECTIVE, overlays=overlays, width=1080,
                        height=1350)
    assert checks.unverified == ()  # an overlay's numbers are the member's own words
    assert checks.coverage > 0
    assert [(flag.rule, flag.element) for flag in checks.risky] == [
        ("guaranteed_results", "overlay")]
    assert not checks.format_findings
    assert own_checks(VISUAL, "english", OBJECTIVE, width=300, height=1350).format_findings
    assert own_checks(VISUAL, "urdu", OBJECTIVE, overlays=overlays).wrong_script


def test_a_picture_with_no_overlay_and_no_size_has_nothing_to_report() -> None:
    assert own_checks(VISUAL, "urdu", OBJECTIVE) == Checks()
