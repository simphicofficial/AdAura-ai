"""The Facebook Feed format profile (FR-046, FR-061, D33). Pure: no I/O.

``facebook_feed.v1`` is a fixture profile: its numbers are AdAura's working values until they
are checked against Meta's current documentation when the publishing package is built (P4).
Facebook Feed is the only placement, so there is one profile.

Every generated picture and text is checked against it, repaired once where that is possible
(``repair.py``), and checked again. Findings name the field and the rule, so a block can be
explained.
"""

import re
import unicodedata
from dataclasses import dataclass, replace
from typing import Any

from adaura.domain.campaigns.campaigns import Objective

PROFILE = "facebook_feed.v1"

# Width and height in pixels for each allowed aspect ratio.
SIZES: dict[str, tuple[int, int]] = {"1:1": (1080, 1080), "4:5": (1080, 1350)}
RATIOS: dict[str, float] = {name: width / height for name, (width, height) in SIZES.items()}
# A ratio this close to an allowed one is only resized.
RATIO_TOLERANCE = 0.01

MAX_PRIMARY_TEXT = 125
MAX_HEADLINE = 40
MAX_DESCRIPTION = 30
MAX_HASHTAGS = 5
MAX_HASHTAG = 30
MAX_EMOJI_RUN = 3

# Call-to-action values a campaign objective may use (FR-055). The first is the default.
CTAS: dict[Objective, tuple[str, ...]] = {
    Objective.SALES: ("SHOP_NOW", "ORDER_NOW", "GET_OFFER"),
    Objective.TRAFFIC: ("LEARN_MORE", "SHOP_NOW"),
    Objective.AWARENESS: ("LEARN_MORE",),
    Objective.ENGAGEMENT: ("LEARN_MORE", "SIGN_UP"),
}
CTA_LABELS = {
    "SHOP_NOW": "Shop Now",
    "LEARN_MORE": "Learn More",
    "ORDER_NOW": "Order Now",
    "GET_OFFER": "Get Offer",
    "SIGN_UP": "Sign Up",
}

LANGUAGES = ("english", "urdu", "roman_urdu")
# The script most of the letters must be in, by language (FR-056).
_ARABIC_SCRIPT = {"urdu"}

LINK = re.compile(
    r"(?i)(?:[a-z][a-z0-9+.\-]*://\S*|www\.\S+|\b[a-z0-9\-]+\.(?:com|net|org|io|ai|co|pk|in|bd)\b\S*)")
_HASHTAG = re.compile(r"#[^\W_][\w]*")
# Zero-width non-joiner is ordinary Urdu spelling; every other invisible character is not.
_ALLOWED_FORMAT = {"‌"}


def is_hidden(char: str) -> bool:
    """Control and invisible format characters hide text from a reviewer."""
    if char in _ALLOWED_FORMAT:
        return False
    return unicodedata.category(char) in ("Cc", "Cf", "Cs", "Co", "Cn")


def is_emoji(char: str) -> bool:
    code = ord(char)
    return (0x1F000 <= code <= 0x1FAFF or 0x2600 <= code <= 0x27BF or 0xFE00 <= code <= 0xFE0F
            or 0x1F1E6 <= code <= 0x1F1FF)


def is_arabic(char: str) -> bool:
    code = ord(char)
    return (0x0600 <= code <= 0x06FF or 0x0750 <= code <= 0x077F or 0xFB50 <= code <= 0xFDFF
            or 0xFE70 <= code <= 0xFEFF)


def longest_emoji_run(text: str) -> int:
    longest = run = 0
    for char in text:
        run = run + 1 if is_emoji(char) else 0
        longest = max(longest, run)
    return longest


def script_matches(text: str, language: str) -> bool:
    """Most letters are in the language's script. Text with no letters matches anything."""
    letters = [char for char in text if char.isalpha()]
    if not letters:
        return True
    arabic = sum(1 for char in letters if is_arabic(char))
    share = arabic / len(letters)
    return share >= 0.6 if language in _ARABIC_SCRIPT else share <= 0.2


def has_mixed_word(text: str) -> bool:
    """One word written in two scripts. Models do this to Urdu: they put a Bengali or Kannada
    letter inside a word, which nobody can read. Whole words of different scripts beside each
    other are fine, such as a brand name in Latin letters in an Urdu text."""
    script = ""
    for char in text:
        if char.isalpha():
            found = unicodedata.name(char, "").split(" ")[0]
            if script and found != script:
                return True
            script = found
        # A vowel sign belongs to its word; anything else ends the word.
        elif not unicodedata.category(char).startswith("M") and char not in _ALLOWED_FORMAT:
            script = ""
    return False


@dataclass(frozen=True)
class Finding:
    field: str
    code: str

    def to_payload(self) -> dict[str, str]:
        return {"field": self.field, "code": self.code}


@dataclass(frozen=True)
class Copy:
    """One copy variant: the Feed text fields of a single-image ad (FR-051 to FR-055)."""

    primary_text: str
    headline: str
    description: str
    hashtags: tuple[str, ...]
    cta: str
    language: str
    tone: str

    def to_document(self) -> dict[str, Any]:
        return {"primary_text": self.primary_text, "headline": self.headline,
                "description": self.description, "hashtags": list(self.hashtags),
                "cta": self.cta, "language": self.language, "tone": self.tone}

    @staticmethod
    def from_document(doc: dict[str, Any]) -> "Copy":
        return Copy(
            primary_text=str(doc.get("primary_text") or ""),
            headline=str(doc.get("headline") or ""),
            description=str(doc.get("description") or ""),
            hashtags=tuple(str(tag) for tag in (doc.get("hashtags") or ()) if tag),
            cta=str(doc.get("cta") or ""),
            language=str(doc.get("language") or ""),
            tone=str(doc.get("tone") or ""),
        )

    @property
    def text(self) -> str:
        """Everything a person reads, for comparing two variants."""
        return " ".join((self.primary_text, self.headline, self.description))

    def with_cta(self, cta: str) -> "Copy":
        return replace(self, cta=cta)


_TEXT_LIMITS = (("primary_text", MAX_PRIMARY_TEXT), ("headline", MAX_HEADLINE),
                ("description", MAX_DESCRIPTION))


def valid_hashtag(tag: str) -> bool:
    return len(tag) <= MAX_HASHTAG and _HASHTAG.fullmatch(tag) is not None


def check_copy(copy: Copy, objective: Objective) -> list[Finding]:
    """Every rule the variant breaks. An empty list means it fits the profile."""
    findings: list[Finding] = []
    for name, limit in _TEXT_LIMITS:
        value = getattr(copy, name)
        if not value.strip():
            findings.append(Finding(name, "empty"))
            continue
        if len(value) > limit:
            findings.append(Finding(name, "too_long"))
        if LINK.search(value):
            findings.append(Finding(name, "link"))
        if any(is_hidden(char) for char in value):
            findings.append(Finding(name, "hidden_characters"))
        if has_mixed_word(value):
            findings.append(Finding(name, "mixed_script"))
        if longest_emoji_run(value) > MAX_EMOJI_RUN:
            findings.append(Finding(name, "emoji_run"))
        if value != value.strip() or "\n" in value:
            findings.append(Finding(name, "whitespace"))
    if len(copy.hashtags) > MAX_HASHTAGS:
        findings.append(Finding("hashtags", "too_many"))
    if any(not valid_hashtag(tag) for tag in copy.hashtags):
        findings.append(Finding("hashtags", "invalid"))
    if len({tag.casefold() for tag in copy.hashtags}) != len(copy.hashtags):
        findings.append(Finding("hashtags", "duplicate"))
    if copy.cta not in CTAS[objective]:
        findings.append(Finding("cta", "not_allowed"))
    if not script_matches(copy.primary_text + copy.headline + copy.description, copy.language):
        findings.append(Finding("language", "wrong_script"))
    return findings


def aspect_of(width: int, height: int) -> str | None:
    """The allowed ratio a picture already has, within tolerance."""
    if width <= 0 or height <= 0:
        return None
    ratio = width / height
    for name, allowed in RATIOS.items():
        if abs(ratio - allowed) / allowed <= RATIO_TOLERANCE:
            return name
    return None


def check_image(width: int, height: int) -> list[Finding]:
    """A picture fits when it has exactly one of the profile's sizes."""
    if (width, height) in SIZES.values():
        return []
    if aspect_of(width, height) is None:
        return [Finding("image", "aspect_ratio")]
    return [Finding("image", "dimensions")]
