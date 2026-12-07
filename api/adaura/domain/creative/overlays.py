"""Text overlays on a visual: discount, limited offer and call to action (FR-050). Pure: no I/O.

The text is exact because our own code draws it, never the image model. A visual carries at
most one overlay of each kind, at a fixed place, so text is never drawn over text. Adding a
kind that is already there replaces it. The picture is always redrawn from the version
without overlays.
"""

import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from adaura.domain.creative.format_rules import CTA_LABELS, LINK, is_arabic, is_hidden

MAX_TEXT = 40
MIN_PERCENT = 1
MAX_PERCENT = 90
# Above this share of the picture, the format check carries a warning (D33).
COVERAGE_WARNING = 0.20
DEFAULT_OFFER = "Limited offer"
DEFAULT_FILL = (17, 17, 17)
# The largest and smallest letter height, as a share of the box's height.
FONT_SHARE = 0.56
MIN_FONT_SHARE = 0.26


class OverlayKind(StrEnum):
    DISCOUNT = "discount"
    LIMITED_OFFER = "limited_offer"
    CTA = "cta"


class OverlayRefused(Exception):
    def __init__(self, field: str) -> None:
        super().__init__(field)
        self.field = field


@dataclass(frozen=True)
class Overlay:
    kind: OverlayKind
    text: str

    def to_payload(self) -> dict[str, str]:
        return {"kind": self.kind.value, "text": self.text}

    @staticmethod
    def from_payload(payload: dict[str, Any]) -> "Overlay":
        return Overlay(OverlayKind(payload["kind"]), str(payload["text"]))


def _clean(text: str) -> str:
    cleaned = unicodedata.normalize("NFC", " ".join(text.split()))
    if (not cleaned or len(cleaned) > MAX_TEXT or LINK.search(cleaned)
            or any(is_hidden(char) for char in cleaned)):
        raise OverlayRefused("text")
    return cleaned


def build(kind: str, *, percent: int | None = None, text: str | None = None,
          cta: str | None = None) -> Overlay:
    """The overlay a request asks for. A member's own text wins; otherwise a discount is
    written from its percentage, an offer uses the default wording and a call to action uses
    the label of the copy's own value."""
    try:
        chosen = OverlayKind(kind)
    except ValueError:
        raise OverlayRefused("kind") from None
    if text is not None and text.strip():
        return Overlay(chosen, _clean(text))
    if chosen is OverlayKind.DISCOUNT:
        if percent is None or not MIN_PERCENT <= percent <= MAX_PERCENT:
            raise OverlayRefused("percent")
        return Overlay(chosen, f"{percent}% OFF")
    if chosen is OverlayKind.LIMITED_OFFER:
        return Overlay(chosen, DEFAULT_OFFER)
    label = CTA_LABELS.get(cta or "")
    if label is None:
        raise OverlayRefused("text")
    return Overlay(chosen, label)


def merge(existing: Sequence[Overlay], new: Overlay) -> tuple[Overlay, ...]:
    """One overlay per kind, in a fixed order."""
    by_kind = {overlay.kind: overlay for overlay in existing}
    by_kind[new.kind] = new
    return tuple(by_kind[kind] for kind in OverlayKind if kind in by_kind)


def box(kind: OverlayKind, width: int, height: int) -> tuple[int, int, int, int]:
    """Where a kind is drawn: the discount badge top right, the offer band across the top
    left, the call to action centred near the bottom. The three never overlap."""
    margin = round(width * 0.04)
    if kind is OverlayKind.DISCOUNT:
        return (round(width * 0.66), margin, width - margin, margin + round(height * 0.09))
    if kind is OverlayKind.LIMITED_OFFER:
        return (margin, margin, round(width * 0.62), margin + round(height * 0.07))
    top = height - margin - round(height * 0.08)
    return (round(width * 0.25), top, round(width * 0.75), height - margin)


def coverage(overlays: Sequence[Overlay], width: int, height: int) -> float:
    """The share of the picture the overlays cover."""
    if width <= 0 or height <= 0:
        return 0.0
    covered = 0
    for overlay in overlays:
        left, top, right, bottom = box(overlay.kind, width, height)
        covered += (right - left) * (bottom - top)
    return covered / (width * height)


def needs_shaping(text: str) -> bool:
    """Arabic-script text must be joined and laid out right to left before it is drawn."""
    return any(is_arabic(char) for char in text)


def parse_colour(value: str | None) -> tuple[int, int, int] | None:
    """A brand colour written as ``#RRGGBB``."""
    if not value:
        return None
    digits = value.strip().lstrip("#")
    if len(digits) != 6:
        return None
    try:
        return (int(digits[0:2], 16), int(digits[2:4], 16), int(digits[4:6], 16))
    except ValueError:
        return None


def _luminance(colour: tuple[int, int, int]) -> float:
    def channel(value: int) -> float:
        share = value / 255
        return share / 12.92 if share <= 0.03928 else ((share + 0.055) / 1.055) ** 2.4

    red, green, blue = (channel(value) for value in colour)
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast(first: tuple[int, int, int], second: tuple[int, int, int]) -> float:
    lighter, darker = sorted((_luminance(first), _luminance(second)), reverse=True)
    return (lighter + 0.05) / (darker + 0.05)


def colours(accent: str | None) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    """The box's fill and the text's colour. The fill is the brand colour; the text is black
    or white, whichever reads better on it."""
    fill = parse_colour(accent) or DEFAULT_FILL
    white, black = (255, 255, 255), (0, 0, 0)
    return fill, white if contrast(fill, white) >= contrast(fill, black) else black
