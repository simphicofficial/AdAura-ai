"""Review rules for one version of an ad item (FR-069 to FR-075, D44, LI-3 to LI-5). Pure:
no I/O.

A reviewer (a model) judges a version against the approved plan and the brand snapshot. It
returns sub-scores with one suggestion each, a short explanation, three brand judgements, a
Feed suitability judgement and policy flags. Everything else is decided here, in code:

* ``read_answer`` accepts the reviewer's answer strictly, or raises ``ReviewInvalid``;
* ``assess`` turns an answer and our own checks into the stored ``Review``: the score from
  1 to 10, exactly one recommendation, the brand, channel and policy findings.

The same ``assess`` reviews a crop or an overlay without a model call: the answer of the
picture it was drawn from is read back (``answer_from``) and judged with new checks.

What must stay true:

* The score is advice. Nothing reads it to approve or publish anything (LI-5).
* The score is computed here from the sub-scores, never taken from the reviewer, and our own
  caps apply whatever the reviewer said (``LANGUAGE_CAP``, ``NUMBER_CAP``,
  ``WRONG_PICTURE``).
* A review has exactly one recommendation, even when every sub-score is 10 (FR-075).
* A policy flag names a rule of the fixed checklist ``meta_policy.v1`` and never blocks. The
  checklist is a fixture until it is checked against Meta's current policy in P4, and every
  flag is shown with ``POLICY_LABEL``.
* Everything the reviewer wrote is cleaned and cut to size before it is stored or shown.

The weights and caps are working values (D44), checked with the test set for AI models
(``docs/agent/AI-MODELS.md``). Changing them changes ``RUBRIC``, which is stored with every review.
"""

import re
import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import (
    LINK,
    Copy,
    Finding,
    check_copy,
    check_image,
    is_hidden,
    script_matches,
)
from adaura.domain.creative.generation import ItemKind
from adaura.domain.creative.overlays import COVERAGE_WARNING, Overlay, coverage

RUBRIC = "rubric.v3"
POLICY_CHECKLIST = "meta_policy.v1"
POLICY_LABEL = "AdAura advice, not Meta's review decision"

MAX_EXPLANATION = 280
MAX_RECOMMENDATION = 200
MAX_NOTE = 160
MAX_SEEN = 120
MAX_FLAGS = 5
MIN_TEXT = 3

# The score may not pass these when our own checks or the reviewer find the problem.
LANGUAGE_CAP = 4
NUMBER_CAP = 6
# A picture whose garment or plan fit is this low scores no higher than that: a beautiful picture
# of another suit, or with the decoration of another festival, cannot be used for this ad.
WRONG_PICTURE = 5
# The format sub-score may not pass this when our own format check does not come out clean.
FORMAT_CAP = 5
# What the differences from the real photos leave of a criterion's sub-score: one small one,
# several small ones, or a clear one.
SMALL_CAP = 8
SMALLS_CAP = 7
CLEAR_CAP = 4
# A picture with a clear fault, a deformed hand or letters nobody can read, scores no higher.
FAULT_CAP = 6


class Criterion(StrEnum):
    GARMENT_FIDELITY = "garment_fidelity"
    BRAND_FIT = "brand_fit"
    PLAN_FIT = "plan_fit"
    FORMAT_FIT = "format_fit"
    CLARITY = "clarity"


# Percent weights per kind of item. The order is also the order in which a tie for the lowest
# sub-score is settled, so garment fidelity, the heaviest, wins a tie on a visual (LI-3).
WEIGHTS: dict[ItemKind, dict[Criterion, int]] = {
    ItemKind.VISUAL: {
        Criterion.GARMENT_FIDELITY: 35, Criterion.BRAND_FIT: 25, Criterion.PLAN_FIT: 20,
        Criterion.FORMAT_FIT: 10, Criterion.CLARITY: 10,
    },
    ItemKind.COPY: {
        Criterion.BRAND_FIT: 30, Criterion.PLAN_FIT: 30, Criterion.CLARITY: 25,
        Criterion.FORMAT_FIT: 15,
    },
}



class Aspect(StrEnum):
    """What a picture is compared on, one by one, with the photo of the real product, the
    approved fitting and the plan."""

    GARMENT_COLOUR = "garment_colour"
    GARMENT_PATTERN = "garment_pattern"
    GARMENT_SHAPE = "garment_shape"
    GARMENT_PIECES = "garment_pieces"
    FACE = "face"
    SKIN_TONE = "skin_tone"
    BODY = "body"
    SETTING = "setting"
    WRITING = "writing"
    REALISM = "realism"


Level = Literal["none", "small", "clear"]
LEVELS: tuple[Level, ...] = ("none", "small", "clear")
# The criterion whose sub-score a difference limits. A changed person counts with the garment:
# both mean the picture no longer shows what was approved.
LIMITS: dict[Aspect, Criterion] = {
    **dict.fromkeys((Aspect.GARMENT_COLOUR, Aspect.GARMENT_PATTERN, Aspect.GARMENT_SHAPE,
                     Aspect.GARMENT_PIECES, Aspect.FACE, Aspect.SKIN_TONE, Aspect.BODY),
                    Criterion.GARMENT_FIDELITY),
    Aspect.SETTING: Criterion.PLAN_FIT,
    Aspect.WRITING: Criterion.CLARITY,
    Aspect.REALISM: Criterion.CLARITY,
}
_GARMENT = (Aspect.GARMENT_COLOUR, Aspect.GARMENT_PATTERN, Aspect.GARMENT_SHAPE,
            Aspect.GARMENT_PIECES)
_PERSON = (Aspect.FACE, Aspect.SKIN_TONE, Aspect.BODY)
# What a picture model gets wrong by itself, whatever the photos show.
FAULTS = (Aspect.WRITING, Aspect.REALISM)


def aspects_of(kind: ItemKind, *, product: bool, person: bool) -> tuple[Aspect, ...]:
    """What can be compared: the garment needs the product photo, the person the fitting."""
    if kind is ItemKind.COPY:
        return ()
    return ((_GARMENT if product else ()) + (_PERSON if person else ())
            + (Aspect.SETTING, *FAULTS))


Judgement = Literal["match", "mismatch"]
JUDGEMENTS: tuple[str, ...] = ("match", "mismatch")
RecommendationKind = Literal["instruct", "regenerate", "rewrite"]

# The fixed checklist (D44, decision 7). A reviewer may only name these rules.
META_POLICY_V1: dict[str, str] = {
    "misleading_claims": "Misleading or unprovable claims",
    "guaranteed_results": "Guaranteed results",
    "personal_attributes": "Addressing a viewer's body, health, religion or finances",
    "before_after": "Before-and-after imagery",
    "adult_content": "Adult or revealing content",
    "sensational_content": "Sensational or shocking content",
    "discrimination": "Discrimination",
    "third_party_brand": "Another brand's name or logo",
    "profanity": "Profanity",
}
# The parts of an item a flag may point at.
ELEMENTS: dict[ItemKind, tuple[str, ...]] = {
    ItemKind.VISUAL: ("image", "overlay"),
    ItemKind.COPY: ("primary_text", "headline", "description", "hashtags", "cta"),
}
# Phrases our own code flags wherever they appear, whatever the reviewer said. A fixture list
# like the checklist: it catches the plain cases and is not a policy engine.
RISKY_PHRASES: dict[str, tuple[str, ...]] = {
    "guaranteed_results": ("guarantee", "guaranteed", "100% results", "results in days"),
    "misleading_claims": ("miracle", "best in the world", "number one in the world"),
    "personal_attributes": ("are you overweight", "are you fat", "your weight problem",
                            "your skin problem", "your debt", "your religion"),
    "sensational_content": ("shocking", "you won't believe"),
}


class ReviewInvalid(Exception):
    """The reviewer's answer cannot be used. One corrected call may follow."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Judged:
    score: int
    suggestion: str


@dataclass(frozen=True)
class Difference:
    """One aspect: what the picture shows, what it should show, and how far apart they are."""

    seen: str
    expected: str
    level: Level

    def to_payload(self) -> dict[str, str]:
        return {"seen": self.seen, "expected": self.expected, "level": self.level}


@dataclass(frozen=True)
class PolicyFlag:
    rule: str
    element: str
    concern: str
    # "reviewer" or "check": who found it.
    source: str = "reviewer"

    def to_payload(self) -> dict[str, str]:
        return {"rule": self.rule, "element": self.element, "concern": self.concern,
                "source": self.source}


@dataclass(frozen=True)
class Answer:
    """What the reviewer said, read strictly. Stored whole, so a crop or an overlay of the
    same picture can be judged again without a model call."""

    criteria: Mapping[Criterion, Judged]
    explanation: str
    language: Judgement
    tone: Judgement
    # Only a picture has a visual style to compare with the brand's.
    visual_style: Judgement | None
    suitable: bool
    suitability_note: str
    flags: tuple[PolicyFlag, ...] = ()
    comparison: Mapping[Aspect, Difference] = field(default_factory=dict)


@dataclass(frozen=True)
class Checks:
    """What our own code found about the same version. The caps come from here."""

    # The text, or an overlay's text, is not in the script of the brand's language.
    wrong_script: bool = False
    # Numbers, percentages and prices found nowhere in what the business told us (LI-4).
    unverified: tuple[str, ...] = ()
    # Feed format rules the version breaks now, and the share of a picture overlays cover.
    format_findings: tuple[Finding, ...] = ()
    coverage: float = 0.0
    risky: tuple[PolicyFlag, ...] = ()


@dataclass(frozen=True)
class Review:
    """One finished review, as it is stored and shown."""

    score: int
    explanation: str
    recommendation_kind: RecommendationKind
    recommendation_text: str
    criteria: dict[str, Any]
    brand_findings: dict[str, Any]
    channel_findings: dict[str, Any]
    policy_flags: tuple[PolicyFlag, ...]
    policy_checklist: str = POLICY_CHECKLIST
    policy_label: str = field(default=POLICY_LABEL, compare=False)


# Reading the reviewer's answer ----------------------------------------------------------------


def _tidy(text: str) -> str:
    return unicodedata.normalize("NFC", " ".join(text.split()))


def _unsafe(text: str) -> bool:
    return LINK.search(text) is not None or any(is_hidden(char) for char in text)


def _written(value: Any, limit: int, name: str, required: bool = True) -> str:
    """Text a model wrote: cut to size rather than refused for its length, refused when it
    carries a link or hidden characters, or when nothing usable is left."""
    if not isinstance(value, str):
        if required or value is not None:
            raise ReviewInvalid(f"{name}_missing")
        return ""
    if _unsafe(value):
        raise ReviewInvalid(f"{name}_unsafe")
    cleaned = _tidy(value)[:limit].rstrip()
    if required and len(cleaned) < MIN_TEXT:
        raise ReviewInvalid(f"{name}_missing")
    return cleaned


def _judgement(value: Any, name: str) -> Judgement:
    if value == "match":
        return "match"
    if value == "mismatch":
        return "mismatch"
    raise ReviewInvalid(f"{name}_invalid")


def read_flags(raw: Any, kind: ItemKind, source: str = "reviewer") -> tuple[PolicyFlag, ...]:
    """The usable flags of a list. A flag with a rule that is not on the checklist, an element
    the item does not have or an unusable concern is dropped: one bad flag does not make a
    review invalid. Duplicates are dropped and the list is cut to ``MAX_FLAGS``."""
    flags: list[PolicyFlag] = []
    seen: set[tuple[str, str]] = set()
    for entry in raw if isinstance(raw, list) else ():
        if not isinstance(entry, Mapping):
            continue
        rule, element = entry.get("rule"), entry.get("element")
        if rule not in META_POLICY_V1 or element not in ELEMENTS[kind]:
            continue
        try:
            concern = _written(entry.get("concern"), MAX_NOTE, "concern")
        except ReviewInvalid:
            continue
        if (rule, element) not in seen:
            seen.add((rule, element))
            flags.append(PolicyFlag(rule, element, concern, source))
    return tuple(flags[:MAX_FLAGS])


def _comparison(raw: Any, aspects: Sequence[Aspect]) -> dict[Aspect, Difference]:
    if not aspects:
        return {}
    if not isinstance(raw, Mapping) or set(raw) != {aspect.value for aspect in aspects}:
        raise ReviewInvalid("comparison_mismatch")
    found: dict[Aspect, Difference] = {}
    for aspect in aspects:
        entry = raw[aspect.value]
        level = entry.get("level") if isinstance(entry, Mapping) else None
        if level not in LEVELS:
            raise ReviewInvalid("comparison_invalid")
        found[aspect] = Difference(
            _written(entry.get("seen"), MAX_SEEN, "seen", required=False),
            _written(entry.get("expected"), MAX_SEEN, "expected", required=False), level)
    return found


def read_answer(raw: Any, kind: ItemKind, aspects: Sequence[Aspect] = ()) -> Answer:
    """The reviewer's answer, or ``ReviewInvalid`` with the first reason. Strict about what
    the score is built from: every criterion of the kind, each an integer from 1 to 10 with a
    usable suggestion, a level for every aspect asked for, and nothing else."""
    if not isinstance(raw, Mapping):
        raise ReviewInvalid("not_an_object")
    given = raw.get("criteria")
    if not isinstance(given, Mapping) or set(given) != {c.value for c in WEIGHTS[kind]}:
        raise ReviewInvalid("criteria_mismatch")
    criteria: dict[Criterion, Judged] = {}
    for criterion in WEIGHTS[kind]:
        entry = given[criterion.value]
        score = entry.get("score") if isinstance(entry, Mapping) else None
        # ``True`` is an int in Python; a score is a whole number and nothing else.
        if type(score) is not int or not 1 <= score <= 10:
            raise ReviewInvalid("score_out_of_range")
        criteria[criterion] = Judged(score, _written(entry.get("suggestion"),
                                                     MAX_RECOMMENDATION, "suggestion"))
    suitability = raw.get("suitability")
    if not isinstance(suitability, Mapping) or type(suitability.get("suitable")) is not bool:
        raise ReviewInvalid("suitability_invalid")
    return Answer(
        criteria=criteria,
        explanation=_written(raw.get("explanation"), MAX_EXPLANATION, "explanation"),
        language=_judgement(raw.get("language"), "language"),
        tone=_judgement(raw.get("tone"), "tone"),
        visual_style=(_judgement(raw.get("visual_style"), "visual_style")
                      if kind is ItemKind.VISUAL else None),
        suitable=suitability["suitable"],
        suitability_note=_written(suitability.get("note"), MAX_NOTE, "note", required=False),
        flags=read_flags(raw.get("policy_flags"), kind),
        comparison=_comparison(raw.get("comparison"), aspects),
    )


# Our own checks -------------------------------------------------------------------------------

_NUMBER = re.compile(r"\d[\d.,]*")
_NUMBER_WORDS = {word: str(number) for number, word in enumerate(
    ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"), start=1)}


def _numbers(text: str) -> list[str]:
    """Every number in a text in one spelling: Western digits, no separators, no trailing
    zeros after a decimal point. Urdu and Arabic digits count as the same numbers."""
    western = "".join(str(unicodedata.digit(char)) if char.isdigit() else char for char in text)
    found = []
    for match in _NUMBER.findall(western):
        number = match.rstrip(".,").replace(",", "")
        if "." in number:
            number = number.rstrip("0").rstrip(".")
        if number:
            found.append(number)
    return found


def unverified_numbers(text: str, known: Iterable[str]) -> tuple[str, ...]:
    """Numbers in an ad text that appear nowhere in what the business told us: the product
    description, the key message, the plan and the overlays (LI-4). A discount or a price the
    model made up is the costly mistake; a number we cannot trace is reported, not removed.
    "Three-piece" in the description makes "3-piece" in the text known."""
    allowed: set[str] = set()
    for source in known:
        allowed.update(_numbers(source))
        allowed.update(_NUMBER_WORDS[word] for word in re.findall(r"[a-z]+", source.lower())
                       if word in _NUMBER_WORDS)
    seen: list[str] = []
    for number in _numbers(text):
        if number not in allowed and number not in seen:
            seen.append(number)
    return tuple(seen)


def risky_flags(texts: Mapping[str, str], kind: ItemKind) -> tuple[PolicyFlag, ...]:
    """Flags for the listed phrases, by element. ``texts`` maps an element to its words."""
    flags: list[PolicyFlag] = []
    for element, text in texts.items():
        if element not in ELEMENTS[kind]:
            continue
        folded = " ".join(text.casefold().split())
        for rule, phrases in RISKY_PHRASES.items():
            if any(re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", folded) for phrase in phrases):
                flags.append(PolicyFlag(rule, element, META_POLICY_V1[rule], "check"))
    return tuple(flags)


def own_checks(kind: ItemKind, language: str, objective: Objective, *,
               copy: Copy | None = None, overlays: Sequence[Overlay] = (),
               width: int | None = None, height: int | None = None,
               known: Iterable[str] = ()) -> Checks:
    """Everything our own code finds about one version, computed the same way for a first
    review and for a crop or an overlay that reuses one. A text is checked field by field; a
    picture by its size and by the overlays our code drew on it. ``known`` is what the
    business told us (product, plan, overlays): a number found there is not "unverified".
    An overlay's own numbers are the member's words, so a picture has no unverified numbers."""
    if kind is ItemKind.COPY:
        assert copy is not None
        words = " ".join((copy.text, *copy.hashtags))
        return Checks(
            wrong_script=not script_matches(copy.text, language),
            unverified=unverified_numbers(words, known),
            format_findings=tuple(check_copy(copy, objective)),
            risky=risky_flags({"primary_text": copy.primary_text, "headline": copy.headline,
                               "description": copy.description,
                               "hashtags": " ".join(copy.hashtags)}, kind))
    drawn = " ".join(overlay.text for overlay in overlays)
    findings: tuple[Finding, ...] = ()
    covered = 0.0
    if width is not None and height is not None:
        findings = tuple(check_image(width, height))
        covered = coverage(overlays, width, height)
    return Checks(wrong_script=not script_matches(drawn, language), format_findings=findings,
                  coverage=covered, risky=risky_flags({"overlay": drawn}, kind))


def compatibility(checks: Checks) -> dict[str, Any]:
    """Ad-format compatibility, from our own format check (FR-071): ``blocked`` when a Feed
    rule is broken, ``warning`` when overlays cover more than a fifth of the picture."""
    status = ("blocked" if checks.format_findings
              else "warning" if checks.coverage > COVERAGE_WARNING else "compatible")
    return {"status": status,
            "findings": [finding.to_payload() for finding in checks.format_findings],
            "overlay_coverage": round(checks.coverage, 3)}


# The review -----------------------------------------------------------------------------------


# What a clear difference means for the member, in our words: a reviewer that has just named one
# may still write "keep it up". The setting and a fault can be repaired by an instruction, so
# theirs reads as one.
_ADVICE = {
    Aspect.GARMENT_COLOUR: "Make a new picture: the colour is not the colour of your product.",
    Aspect.GARMENT_PATTERN: "Make a new picture: the embroidery or print is not the one of your "
                            "product.",
    Aspect.GARMENT_SHAPE: "Make a new picture: the length or cut is not the one of your product.",
    Aspect.GARMENT_PIECES: "Make a new picture: a piece of the outfit is missing or was added.",
    Aspect.FACE: "Make a new picture: this is not the model you approved.",
    Aspect.SKIN_TONE: "Make a new picture: the model's skin tone has changed.",
    Aspect.BODY: "Make a new picture: the model's build or hair has changed.",
    Aspect.SETTING: "Change the background so that it suits the campaign's occasion and place.",
    Aspect.WRITING: "Remove the letters in the background: nobody can read them.",
    Aspect.REALISM: "Correct the hands, feet, face or objects that do not look real.",
}


def points(answer: Answer, criterion: Criterion) -> int:
    """A criterion's sub-score after the differences the reviewer itself listed: a model likes
    to give 10 to a picture in which it has just named a clear difference."""
    levels = [difference.level for aspect, difference in answer.comparison.items()
              if LIMITS[aspect] is criterion]
    small = levels.count("small")
    limit = (CLEAR_CAP if "clear" in levels else SMALLS_CAP if small > 1
             else SMALL_CAP if small else 10)
    return min(answer.criteria[criterion].score, limit)


def score(answer: Answer, kind: ItemKind, checks: Checks) -> int:
    """The weighted sub-scores as one whole number from 1 to 10, then our caps. The same
    answer and checks always give the same score."""
    clean = not checks.format_findings and checks.coverage <= COVERAGE_WARNING
    total = 0
    for criterion, weight in WEIGHTS[kind].items():
        value = points(answer, criterion)
        if criterion is Criterion.FORMAT_FIT and not clean:
            value = min(value, FORMAT_CAP)
        total += value * weight
    # Whole-number rounding, halves up: (total / 100) rounded without floating point.
    result = (total + 50) // 100
    if answer.language == "mismatch" or checks.wrong_script:
        result = min(result, LANGUAGE_CAP)
    if checks.unverified:
        result = min(result, NUMBER_CAP)
    if kind is ItemKind.VISUAL:
        fits = min(points(answer, criterion)
                   for criterion in (Criterion.GARMENT_FIDELITY, Criterion.PLAN_FIT))
        if fits <= WRONG_PICTURE:
            result = min(result, fits)
        if any(difference.level == "clear" for aspect, difference in answer.comparison.items()
               if aspect in FAULTS):
            result = min(result, FAULT_CAP)
    return max(1, min(10, result))


def recommendation(answer: Answer, kind: ItemKind) -> tuple[RecommendationKind, str]:
    """Exactly one: what to do about the lowest sub-score, a tie settled by the order of
    ``WEIGHTS``: our own words for a clear difference, otherwise the reviewer's suggestion.
    A picture whose weakest point is the garment needs a new picture, because an instruction
    cannot repair the garment (LI-3)."""
    lowest = min(WEIGHTS[kind], key=lambda criterion: points(answer, criterion))
    text = next((_ADVICE[aspect] for aspect, difference in answer.comparison.items()
                 if LIMITS[aspect] is lowest and difference.level == "clear"),
                answer.criteria[lowest].suggestion)
    if kind is ItemKind.COPY:
        return "rewrite", text
    return ("regenerate" if lowest is Criterion.GARMENT_FIDELITY else "instruct"), text


def _merge(first: Sequence[PolicyFlag], second: Sequence[PolicyFlag]) -> tuple[PolicyFlag, ...]:
    """Our own flags first: they do not depend on what a model noticed."""
    merged: dict[tuple[str, str], PolicyFlag] = {}
    for flag in (*first, *second):
        merged.setdefault((flag.rule, flag.element), flag)
    return tuple(merged.values())[:MAX_FLAGS]


def assess(answer: Answer, kind: ItemKind, checks: Checks) -> Review:
    """The review that is stored: the reviewer's judgement and our own checks together."""
    action, text = recommendation(answer, kind)
    language: Judgement = ("mismatch" if answer.language == "mismatch" or checks.wrong_script
                           else "match")
    brand: dict[str, Any] = {"language": language, "tone": answer.tone}
    if answer.visual_style is not None:
        brand["visual_style"] = answer.visual_style
    if checks.unverified:
        brand["unverified_numbers"] = list(checks.unverified)
    return Review(
        score=score(answer, kind, checks),
        explanation=answer.explanation,
        recommendation_kind=action,
        recommendation_text=text,
        # ``language`` here is the reviewer's own judgement; the one in ``brand_findings``
        # also counts our script check.
        criteria={"rubric": RUBRIC, "language": answer.language,
                  "scores": {criterion.value: {"score": judged.score,
                                               "suggestion": judged.suggestion}
                             for criterion, judged in answer.criteria.items()},
                  "comparison": {aspect.value: difference.to_payload()
                                 for aspect, difference in answer.comparison.items()}},
        brand_findings=brand,
        channel_findings={
            "suitability": {"suitable": answer.suitable, "note": answer.suitability_note},
            "compatibility": compatibility(checks)},
        policy_flags=_merge(checks.risky, answer.flags),
    )


def answer_from(review: Mapping[str, Any], kind: ItemKind) -> Answer:
    """The reviewer's answer read back from a stored review (its ``criteria``,
    ``brand_findings``, ``channel_findings``, ``policy_flags`` and ``explanation``), for
    judging a crop or an overlay of the same picture. Our own flags and findings are left
    out: they are found again for the new version. A review from before the comparison existed
    raises ``KeyError``, so the picture is reviewed afresh."""
    comparison = review["criteria"]["comparison"]
    brand, suitability = review["brand_findings"], review["channel_findings"]["suitability"]
    return read_answer({
        "criteria": review["criteria"]["scores"],
        "explanation": review["explanation"],
        "language": review["criteria"]["language"],
        "tone": brand["tone"],
        "visual_style": brand.get("visual_style"),
        "suitability": suitability,
        "policy_flags": [flag for flag in review.get("policy_flags", ())
                         if flag.get("source") == "reviewer"],
        "comparison": comparison,
    }, kind, tuple(Aspect(name) for name in comparison))


def prioritized(reviews: Sequence[tuple[UUID, ItemKind, int, int]]) -> UUID | None:
    """Of several reviews shown together, the one whose recommendation comes first (FR-075):
    the lowest score; a tie goes to the visual, then to the lower slot. Each entry is
    ``(review id, kind, slot, score)``."""
    if not reviews:
        return None
    return min(reviews, key=lambda r: (r[3], r[1] is not ItemKind.VISUAL, r[2], str(r[0])))[0]
