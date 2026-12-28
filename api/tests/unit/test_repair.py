"""The one repair pass (D33): what it fixes, and what stays blocked."""

from dataclasses import replace

import pytest

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import (
    MAX_HASHTAGS,
    MAX_PRIMARY_TEXT,
    SIZES,
    Copy,
    check_copy,
)
from adaura.domain.creative.repair import (
    MAX_CROP_LOSS,
    FitPlan,
    plan_fit,
    repair_copy,
    shorten,
)

GOOD = Copy("A lawn suit for long summer days.", "Summer lawn, new in", "Three piece, embroidered",
            ("#lawn",), "SHOP_NOW", "english", "warm")


def test_a_picture_already_at_a_feed_size_needs_nothing() -> None:
    assert plan_fit(1080, 1080) == FitPlan("1:1", "none")
    assert plan_fit(1080, 1350) == FitPlan("4:5", "none")


def test_the_right_ratio_at_another_size_is_resized() -> None:
    assert plan_fit(2048, 2048) == FitPlan("1:1", "resize")
    assert plan_fit(1024, 1280) == FitPlan("4:5", "resize")
    assert plan_fit(2048, 2048).size == SIZES["1:1"]  # type: ignore[union-attr]


def test_a_small_overhang_is_cropped_around_the_centre() -> None:
    plan = plan_fit(1100, 1000)  # 9% too wide for a square
    assert plan == FitPlan("1:1", "crop", box=(50, 0, 1050, 1000))
    tall = plan_fit(1000, 1400)  # nearest is 4:5: keep 1250 of 1400 rows
    assert tall == FitPlan("4:5", "crop", box=(0, 75, 1000, 1325))


def test_the_crop_limit_is_inclusive_and_more_is_padded() -> None:
    # A square target keeps the height: losing exactly 15% of the width is still a crop.
    assert 1 - 850 / 1000 == pytest.approx(MAX_CROP_LOSS)
    assert plan_fit(1000, 850) is not None
    wide = plan_fit(1300, 1000)  # 23% would be lost: pad instead
    assert wide is not None and wide.action == "pad" and wide.aspect == "1:1"
    assert wide.inner == (1080, 831) and wide.box is None


def test_a_picture_too_far_from_any_feed_ratio_is_blocked() -> None:
    assert plan_fit(1920, 1080) is None  # 16:9 would be 44% padding
    tall = plan_fit(1080, 1920)  # 9:16 fits a 4:5 canvas with 30% padding
    assert tall is not None and tall.action == "pad" and tall.inner == (759, 1350)
    assert plan_fit(600, 2000) is None
    assert plan_fit(0, 100) is None and plan_fit(100, -1) is None


def test_every_plan_ends_at_a_feed_size() -> None:
    for width in range(600, 2100, 137):
        for height in range(600, 2100, 149):
            plan = plan_fit(width, height)
            if plan is None:
                continue
            assert plan.size in SIZES.values()
            if plan.box is not None:
                left, top, right, bottom = plan.box
                assert 0 <= left < right <= width and 0 <= top < bottom <= height
            if plan.inner is not None:
                assert plan.inner[0] <= plan.size[0] and plan.inner[1] <= plan.size[1]


def test_text_is_cut_at_a_word_with_no_dangling_punctuation() -> None:
    assert shorten("short", 10) == "short"
    assert shorten("Fine cotton lawn, embroidered by hand", 18) == "Fine cotton lawn"
    assert shorten("a" * 50, 20) == "a" * 20  # no space to cut at
    assert shorten("New season - now in stores", 13) == "New season"


def test_a_long_text_ends_with_its_last_whole_sentence() -> None:
    # A real model's text: cut at a word it read "before the offer ends June".
    text = ("Upgrade your wardrobe with our new summer collection. Get this three-piece "
            "embroidered lawn suit before the offer ends June 30.")
    assert shorten(text, 125) == "Upgrade your wardrobe with our new summer collection."
    urdu = "گرمیوں کے لیے نیا لان سوٹ آ گیا ہے۔ ابھی دیکھیں اور آج ہی آرڈر کریں"
    assert shorten(urdu, 45) == "گرمیوں کے لیے نیا لان سوٹ آ گیا ہے۔"
    # A short form is not the end of a sentence, and a very short sentence says too little.
    assert shorten("Hand-made lawn suits for Rs. 4500 this week only", 35) == (
        "Hand-made lawn suits for Rs. 4500")
    assert shorten("New! Hand-embroidered lawn suits for summer", 30) == (
        "New! Hand-embroidered lawn")


def test_repair_makes_a_fixable_variant_fit() -> None:
    broken = replace(
        GOOD,
        primary_text="  Visit https://example.com ​" + "great lawn " * 20,
        headline="Sale \U0001F525\U0001F525\U0001F525\U0001F525\U0001F525 now",
        hashtags=("lawn", "#Lawn", "# summer", "#bad tag!", *(f"#t{i}" for i in range(9))),
        cta="BOOK_NOW")
    assert check_copy(broken, Objective.SALES)
    fixed = repair_copy(broken, Objective.SALES)
    assert check_copy(fixed, Objective.SALES) == []
    assert len(fixed.primary_text) <= MAX_PRIMARY_TEXT and "example.com" not in fixed.primary_text
    assert fixed.headline == "Sale \U0001F525\U0001F525\U0001F525 now"
    assert fixed.hashtags[:2] == ("#lawn", "#summer") and len(fixed.hashtags) == MAX_HASHTAGS
    assert fixed.cta == "SHOP_NOW"


def test_repair_is_idempotent_and_leaves_good_text_alone() -> None:
    assert repair_copy(GOOD, Objective.SALES) == GOOD
    once = repair_copy(replace(GOOD, primary_text="x " * 200), Objective.SALES)
    assert repair_copy(once, Objective.SALES) == once


def test_some_text_cannot_be_repaired() -> None:
    # Nothing but a link: cleaning leaves it empty, so the variant stays blocked.
    empty = repair_copy(replace(GOOD, headline="https://example.com"), Objective.SALES)
    assert [(f.field, f.code) for f in check_copy(empty, Objective.SALES)] == [
        ("headline", "empty")]
    wrong = repair_copy(replace(GOOD, language="urdu"), Objective.SALES)
    assert [(f.field, f.code) for f in check_copy(wrong, Objective.SALES)] == [
        ("language", "wrong_script")]
