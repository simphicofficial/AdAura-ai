"""Overlay wording, placement and colours (FR-050)."""

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.creative.overlays import (
    COVERAGE_WARNING,
    DEFAULT_FILL,
    DEFAULT_OFFER,
    MAX_MESSAGE,
    MAX_TEXT,
    Overlay,
    OverlayKind,
    OverlayRefused,
    Spot,
    box,
    build,
    colours,
    contrast,
    coverage,
    merge,
    needs_shaping,
    parse_colour,
)

BADGES = (OverlayKind.DISCOUNT, OverlayKind.LIMITED_OFFER, OverlayKind.CTA)


def message(text: str = "The winter edit", spot: str = "centre") -> Overlay:
    return build("message", text=text, spot=spot)


def test_default_wording() -> None:
    assert build("discount", percent=20) == Overlay(OverlayKind.DISCOUNT, "20% OFF")
    assert build("limited_offer") == Overlay(OverlayKind.LIMITED_OFFER, DEFAULT_OFFER)
    assert build("cta", cta="SHOP_NOW") == Overlay(OverlayKind.CTA, "Shop Now")
    assert DEFAULT_OFFER == "Limited offer"


def test_a_members_own_text_wins() -> None:
    assert build("discount", percent=20, text="  Flat  30% off ").text == "Flat 30% off"
    assert build("limited_offer", text="صرف اس ہفتے").text == "صرف اس ہفتے"
    assert build("cta", text="x" * MAX_TEXT).text == "x" * MAX_TEXT
    assert build("discount", percent=5, text="   ").text == "5% OFF"  # blank is not text


@pytest.mark.parametrize(("kind", "kwargs", "field"), [
    ("sticker", {}, "kind"),
    ("discount", {}, "percent"),
    ("discount", {"percent": 0}, "percent"),
    ("discount", {"percent": 91}, "percent"),
    ("cta", {}, "text"),
    ("cta", {"cta": "DANCE"}, "text"),
    ("cta", {"text": "x" * (MAX_TEXT + 1)}, "text"),
    ("limited_offer", {"text": "see www.example.com"}, "text"),
    ("limited_offer", {"text": "now​here"}, "text"),
    ("message", {"spot": "centre"}, "text"),
    ("message", {"text": "x" * (MAX_MESSAGE + 1), "spot": "centre"}, "text"),
    ("message", {"text": "The winter edit"}, "spot"),
    ("message", {"text": "The winter edit", "spot": "left"}, "spot"),
])
def test_refusals_name_the_field(kind: str, kwargs: dict[str, object], field: str) -> None:
    with pytest.raises(OverlayRefused) as refused:
        build(kind, **kwargs)  # type: ignore[arg-type]
    assert refused.value.field == field


def test_percent_limits_are_inclusive() -> None:
    assert build("discount", percent=1).text == "1% OFF"
    assert build("discount", percent=90).text == "90% OFF"


def test_one_overlay_per_kind_in_a_fixed_order() -> None:
    cta, offer = build("cta", cta="SHOP_NOW"), build("limited_offer")
    old, new = build("discount", percent=10), build("discount", percent=25)
    merged = merge(merge(merge((), cta), old), offer)
    assert [o.kind for o in merged] == [OverlayKind.DISCOUNT, OverlayKind.LIMITED_OFFER,
                                        OverlayKind.CTA]
    replaced = merge(merged, new)
    assert len(replaced) == 3 and replaced[0].text == "25% OFF"  # the old discount is gone
    assert Overlay.from_payload(new.to_payload()) == new


def test_a_message_keeps_its_place_and_stands_alone() -> None:
    placed = message()
    assert placed == Overlay(OverlayKind.MESSAGE, "The winter edit", Spot.CENTRE)
    assert Overlay.from_payload(placed.to_payload()) == placed
    assert "spot" not in build("discount", percent=10).to_payload()
    badge = build("discount", percent=10)
    assert merge((badge,), placed) == (placed,), "text is never drawn over text"
    assert merge((placed,), badge) == (badge,)
    assert merge((placed,), message(spot="top_left"))[0].spot is Spot.TOP_LEFT


@pytest.mark.parametrize("size", [(1080, 1080), (1080, 1350)])
def test_a_message_fits_in_the_picture_in_every_place(size: tuple[int, int]) -> None:
    for spot in Spot:
        left, top, right, bottom = box(OverlayKind.MESSAGE, *size, spot)
        assert 0 < left < right < size[0] and 0 < top < bottom < size[1]
        assert 0 < coverage((message(spot=spot),), *size) < COVERAGE_WARNING


@pytest.mark.parametrize("size", [(1080, 1080), (1080, 1350)])
def test_boxes_stay_inside_the_picture_and_never_overlap(size: tuple[int, int]) -> None:
    boxes = [box(kind, *size) for kind in BADGES]
    for left, top, right, bottom in boxes:
        assert 0 <= left < right <= size[0] and 0 <= top < bottom <= size[1]
    for index, first in enumerate(boxes):
        for second in boxes[index + 1:]:
            apart = (first[2] <= second[0] or second[2] <= first[0]
                     or first[3] <= second[1] or second[3] <= first[1])
            assert apart
    everything = [Overlay(kind, "x") for kind in BADGES]
    assert 0 < coverage(everything, *size) < COVERAGE_WARNING
    assert coverage(everything, 0, 0) == 0.0 and coverage((), *size) == 0.0


def test_only_arabic_script_needs_shaping() -> None:
    assert needs_shaping("صرف آج") and needs_shaping("Sale آج")
    assert not needs_shaping("Sirf aaj") and not needs_shaping("20% OFF")


@pytest.mark.parametrize(("value", "expected"), [
    ("#B5179E", (181, 23, 158)), ("b5179e", (181, 23, 158)), (" #000000 ", (0, 0, 0)),
    (None, None), ("", None), ("#fff", None), ("#gggggg", None), ("#1234567", None),
])
def test_brand_colours_are_parsed_strictly(value: str | None,
                                           expected: tuple[int, int, int] | None) -> None:
    assert parse_colour(value) == expected


def test_text_is_black_or_white_whichever_reads_better() -> None:
    assert colours("#000000") == ((0, 0, 0), (255, 255, 255))
    assert colours("#FFFFFF") == ((255, 255, 255), (0, 0, 0))
    assert colours("#FFE600")[1] == (0, 0, 0)
    assert colours("not a colour") == (DEFAULT_FILL, (255, 255, 255))
    assert contrast((0, 0, 0), (255, 255, 255)) == pytest.approx(21.0)


@given(st.tuples(st.integers(0, 255), st.integers(0, 255), st.integers(0, 255)))
def test_overlay_text_is_always_readable(colour: tuple[int, int, int]) -> None:
    fill, text = colours("#{:02x}{:02x}{:02x}".format(*colour))
    assert fill == colour
    assert contrast(fill, text) >= 4.5  # the WCAG AA ratio for normal text
