"""One deterministic repair pass for a picture or a text that breaks the Feed profile (FR-061,
D33). Pure: no I/O. The caller checks the result again; whatever still fails is blocked.

A picture is only ever resized, centre-cropped or padded. A text is only ever shortened or
cleaned: a repair never writes new words.
"""

import re
from dataclasses import dataclass, replace
from typing import Literal

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import (
    CTAS,
    LINK,
    MAX_DESCRIPTION,
    MAX_EMOJI_RUN,
    MAX_HASHTAGS,
    MAX_HEADLINE,
    MAX_PRIMARY_TEXT,
    RATIOS,
    SIZES,
    Copy,
    aspect_of,
    is_emoji,
    is_hidden,
    valid_hashtag,
)

# Cropping may remove at most this share of the picture; beyond it the picture is padded.
MAX_CROP_LOSS = 0.15
# Padding may cover at most this share of the result; beyond it the picture is blocked.
MAX_PAD_SHARE = 0.40

# The end of a sentence. A full stop counts after a word of four letters or more, so that a
# short form such as "Rs." does not end one.
_SENTENCE_END = re.compile(r"(?:[!?۔؟]|(?<=[^\W\d_]{4})\.)(?=\s)")

FitAction = Literal["none", "resize", "crop", "pad"]


@dataclass(frozen=True)
class FitPlan:
    """How to bring a picture to a Feed size. ``box`` is the source region to keep (crop) and
    ``inner`` the size the picture is drawn at inside the padded canvas (pad)."""

    aspect: str
    action: FitAction
    box: tuple[int, int, int, int] | None = None
    inner: tuple[int, int] | None = None

    @property
    def size(self) -> tuple[int, int]:
        return SIZES[self.aspect]


def plan_fit(width: int, height: int) -> FitPlan | None:
    """The single repair for a picture of this size, or None when it must be blocked."""
    if width <= 0 or height <= 0:
        return None
    exact = aspect_of(width, height)
    if exact is not None:
        return FitPlan(exact, "none" if (width, height) == SIZES[exact] else "resize")
    ratio = width / height
    nearest = min(RATIOS, key=lambda name: abs(RATIOS[name] - ratio))
    target = RATIOS[nearest]
    if ratio > target:  # too wide: keep the full height
        keep_width = max(1, round(height * target))
        loss = 1 - keep_width / width
        left = (width - keep_width) // 2
        box = (left, 0, left + keep_width, height)
    else:  # too tall: keep the full width
        keep_height = max(1, round(width / target))
        loss = 1 - keep_height / height
        top = (height - keep_height) // 2
        box = (0, top, width, top + keep_height)
    if loss <= MAX_CROP_LOSS:
        return FitPlan(nearest, "crop", box=box)
    out_width, out_height = SIZES[nearest]
    scale = min(out_width / width, out_height / height)
    inner = (max(1, round(width * scale)), max(1, round(height * scale)))
    pad_share = 1 - (inner[0] * inner[1]) / (out_width * out_height)
    if pad_share > MAX_PAD_SHARE:
        return None
    return FitPlan(nearest, "pad", inner=inner)


def _clean(text: str) -> str:
    """Drop links and invisible characters, shorten emoji runs, and tidy the spacing."""
    text = LINK.sub("", text)
    kept: list[str] = []
    run = 0
    for char in text:
        if is_hidden(char) and char not in "\n\t":
            continue
        run = run + 1 if is_emoji(char) else 0
        if run > MAX_EMOJI_RUN:
            continue
        kept.append(char)
    return " ".join("".join(kept).split())


def shorten(text: str, limit: int) -> str:
    """Keep the whole sentences that fit, when they are at least a third of the limit: half a
    sentence can say something else, such as an offer without its last day. Otherwise cut at a
    word boundary and leave no dangling punctuation."""
    if len(text) <= limit:
        return text
    cut = text[:limit + 1]
    ends = [match.end() for match in _SENTENCE_END.finditer(cut)]
    if ends and ends[-1] >= limit // 3:
        return cut[:ends[-1]]
    space = cut.rfind(" ")
    cut = cut[:space] if space >= limit // 2 else text[:limit]
    return cut.rstrip(" ,;:-–—·|/&(،؛").rstrip()


def _hashtags(tags: tuple[str, ...]) -> tuple[str, ...]:
    kept: list[str] = []
    seen: set[str] = set()
    for raw in tags:
        tag = "".join(char for char in raw if not char.isspace() and not is_hidden(char))
        tag = "#" + tag.lstrip("#")
        if not valid_hashtag(tag) or tag.casefold() in seen:
            continue
        seen.add(tag.casefold())
        kept.append(tag)
        if len(kept) == MAX_HASHTAGS:
            break
    return tuple(kept)


def repair_copy(copy: Copy, objective: Objective) -> Copy:
    """The one repair pass for a text variant. A call to action the objective does not allow
    becomes the objective's default."""
    allowed = CTAS[objective]
    return replace(
        copy,
        primary_text=shorten(_clean(copy.primary_text), MAX_PRIMARY_TEXT),
        headline=shorten(_clean(copy.headline), MAX_HEADLINE),
        description=shorten(_clean(copy.description), MAX_DESCRIPTION),
        hashtags=_hashtags(copy.hashtags),
        cta=copy.cta if copy.cta in allowed else allowed[0],
    )
