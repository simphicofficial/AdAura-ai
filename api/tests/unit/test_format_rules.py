"""The Facebook Feed profile (D33): both sides of every limit."""

import pytest

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import (
    CTAS,
    MAX_DESCRIPTION,
    MAX_HEADLINE,
    MAX_PRIMARY_TEXT,
    Copy,
    Finding,
    aspect_of,
    check_copy,
    check_image,
    has_mixed_word,
    is_hidden,
    longest_emoji_run,
    script_matches,
    valid_hashtag,
)
from adaura.domain.creative.repair import repair_copy

GOOD = Copy("A lawn suit for long summer days.", "Summer lawn, new in", "Three piece, embroidered",
            ("#lawn", "#summer"), "SHOP_NOW", "english", "warm")


def codes(copy: Copy, objective: Objective = Objective.SALES) -> set[tuple[str, str]]:
    return {(f.field, f.code) for f in check_copy(copy, objective)}


def test_a_variant_inside_every_limit_has_no_findings() -> None:
    assert check_copy(GOOD, Objective.SALES) == []


@pytest.mark.parametrize(("field", "limit"), [
    ("primary_text", MAX_PRIMARY_TEXT), ("headline", MAX_HEADLINE),
    ("description", MAX_DESCRIPTION)])
def test_text_limits_are_inclusive(field: str, limit: int) -> None:
    from dataclasses import replace
    assert check_copy(replace(GOOD, **{field: "a" * limit}), Objective.SALES) == []
    assert codes(replace(GOOD, **{field: "a" * (limit + 1)})) == {(field, "too_long")}
    assert codes(replace(GOOD, **{field: "  "})) == {(field, "empty")}


@pytest.mark.parametrize(("text", "code"), [
    ("Shop at https://example.com now", "link"),
    ("Shop at www.example.pk now", "link"),
    ("Shop at brand.com today", "link"),
    ("Hidden​text here", "hidden_characters"),
    ("Turn‮back", "hidden_characters"),
    ("Sale \U0001F525\U0001F525\U0001F525\U0001F525", "emoji_run"),
    (" leading space", "whitespace"),
    ("two\nlines", "whitespace"),
])
def test_unclean_text_is_found(text: str, code: str) -> None:
    from dataclasses import replace
    assert ("primary_text", code) in codes(replace(GOOD, primary_text=text))


def test_three_emoji_in_a_row_and_the_urdu_joiner_are_allowed() -> None:
    assert longest_emoji_run("ok \U0001F525\U0001F525\U0001F525 ok") == 3
    assert not is_hidden("‌") and is_hidden("​") and is_hidden("\x07")


def test_hashtag_rules() -> None:
    from dataclasses import replace
    assert valid_hashtag("#lawn2026") and valid_hashtag("#لان")
    assert not valid_hashtag("lawn") and not valid_hashtag("#") and not valid_hashtag("#a b")
    assert not valid_hashtag("#" + "a" * 30)
    five = tuple(f"#tag{i}" for i in range(5))
    assert check_copy(replace(GOOD, hashtags=five), Objective.SALES) == []
    assert check_copy(replace(GOOD, hashtags=()), Objective.SALES) == []
    assert codes(replace(GOOD, hashtags=(*five, "#six"))) == {("hashtags", "too_many")}
    assert codes(replace(GOOD, hashtags=("#Lawn", "#lawn"))) == {("hashtags", "duplicate")}
    assert codes(replace(GOOD, hashtags=("#ok", "no hash"))) == {("hashtags", "invalid")}


@pytest.mark.parametrize("objective", list(Objective))
def test_the_call_to_action_follows_the_objective(objective: Objective) -> None:
    for cta in CTAS[objective]:
        assert check_copy(GOOD.with_cta(cta), objective) == []
    assert codes(GOOD.with_cta("BUY_TICKETS"), objective) == {("cta", "not_allowed")}
    assert codes(GOOD.with_cta(""), objective) == {("cta", "not_allowed")}


def test_awareness_cannot_sell() -> None:
    assert codes(GOOD.with_cta("SHOP_NOW"), Objective.AWARENESS) == {("cta", "not_allowed")}


def test_the_script_must_match_the_language() -> None:
    from dataclasses import replace
    urdu = replace(GOOD, primary_text="گرمیوں کے لیے نیا لان سوٹ", headline="نیا لان",
                   description="تین پیس", language="urdu")
    assert check_copy(urdu, Objective.SALES) == []
    assert codes(replace(urdu, language="english")) == {("language", "wrong_script")}
    assert codes(replace(GOOD, language="urdu")) == {("language", "wrong_script")}
    assert check_copy(replace(GOOD, language="roman_urdu"), Objective.SALES) == []
    assert script_matches("50% !!!", "urdu")  # nothing to judge


@pytest.mark.parametrize(("field", "value"), [
    # Both came from a real model: Bengali and Kannada letters inside Urdu words.
    ("primary_text", "گرمیوں کے لیے خوبصورت ایمب্রಾಯڈری سوٹ"), ("headline", "نور تھریডস"),
    ("description", "Lawn sуit"),  # a Cyrillic letter that looks Latin
])
def test_a_word_in_two_scripts_is_refused(field: str, value: str) -> None:
    from dataclasses import replace
    copy = replace(GOOD, **{field: value})
    assert (field, "mixed_script") in codes(copy)
    assert (field, "mixed_script") in codes(repair_copy(copy, Objective.SALES))


@pytest.mark.parametrize("value", [
    "Noor Threads کا نیا T-شرٹ", "3-پیس سوٹ", "নূর Threads", "Café-style kurta", "50% OFF",
    "خوبصورتی‌ کے", "साड़ी by Noor",
])
def test_words_of_different_scripts_may_stand_beside_each_other(value: str) -> None:
    assert not has_mixed_word(value)


def test_copy_round_trips_through_its_document() -> None:
    assert Copy.from_document(GOOD.to_document()) == GOOD
    empty = Copy.from_document({"hashtags": None, "headline": None})
    assert empty.hashtags == () and empty.headline == ""
    assert Finding("cta", "not_allowed").to_payload() == {"field": "cta", "code": "not_allowed"}


@pytest.mark.parametrize(("size", "expected"), [
    ((1080, 1080), []), ((1080, 1350), []),
    ((2160, 2160), [Finding("image", "dimensions")]),
    ((1080, 1340), [Finding("image", "dimensions")]),
    ((1920, 1080), [Finding("image", "aspect_ratio")]),
    ((1080, 1920), [Finding("image", "aspect_ratio")]),
])
def test_image_sizes(size: tuple[int, int], expected: list[Finding]) -> None:
    assert check_image(*size) == expected


def test_aspect_tolerance() -> None:
    assert aspect_of(1000, 1000) == "1:1" and aspect_of(1000, 1009) == "1:1"
    assert aspect_of(800, 1000) == "4:5"
    assert aspect_of(1000, 1100) is None and aspect_of(0, 10) is None
