"""Generation sets: one request for 3 to 5 visuals and at least 2 copy variants (FR-041 to
FR-047, FR-051 to FR-060, D34). Pure: no I/O.

A set is made from one exact state of the campaign, named by a fingerprint: the approved plan
version, the brand snapshot, the presentation mode, the product images and the accepted
fitting. When any of them changes the fingerprint no longer matches and the set is stale.

Each visual is a slot with its own treatment, its own credit hold and at most two counted
model calls. A slot is charged when it delivers a picture; the copy set is charged once, when
two variants exist.
"""

import difflib
import hashlib
import json
import unicodedata
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Literal
from uuid import UUID

from adaura.domain.creative.format_rules import LINK, Finding, is_hidden

MIN_VISUALS = 3
MAX_VISUALS = 5
DEFAULT_VISUALS = 4
# Variants asked for, and how many a complete set needs (FR-058).
COPY_VARIANTS = 3
MIN_COPY = 2
# Model calls that count against one visual slot. Rate limits and outages do not count: the
# job retries those.
SLOT_ATTEMPTS = 2
# Hamming distance between 64-bit perceptual hashes below which two pictures are the same.
MIN_DISTANCE = 10
COPY_SIMILARITY = 0.9
MAX_SCENE = 200
MAX_TONES = 2
TONES = ("warm", "playful", "elegant", "bold", "festive", "urgent", "minimal", "trustworthy")

VISUAL_OPERATION = "creative.visual"
COPY_OPERATION = "creative.copy_set"

STAGE_INPUT = "creative_input"
STAGE_GENERATING = "generating"
STAGE_REVIEW = "content_review"
# A G2 approval stands over the selected content (``selection.py``, D42).
STAGE_APPROVED = "content_approved"
# Where a new set, or a retry of one, may be asked for. Approved content stays approved while
# another set is made: the stage returns to ``content_approved`` when that set closes.
REQUEST_STAGES = frozenset({STAGE_INPUT, STAGE_REVIEW, STAGE_APPROVED})


class Treatment(StrEnum):
    STUDIO = "studio"
    LIFESTYLE = "lifestyle"
    PROMOTIONAL = "promotional"


class ItemKind(StrEnum):
    VISUAL = "visual"
    COPY = "copy"


class ItemStatus(StrEnum):
    PENDING = "pending"
    READY = "ready"
    FAILED = "failed"
    BLOCKED = "blocked"


class SetStatus(StrEnum):
    RUNNING = "running"
    COMPLETE = "complete"
    PARTIAL = "partial"
    FAILED = "failed"
    STALE = "stale"


GenerationRefusal = Literal[
    "not_found", "forbidden", "stale_revision", "invalid_request", "plan_not_approved",
    "inputs_missing", "fitting_required", "generation_in_progress", "content_locked",
    "set_stale", "nothing_missing", "not_a_visual", "item_not_ready", "stale_version",
    "invalid_overlay",
    # Studio actions on one item (``studio.py``).
    "not_a_text", "set_not_delivered", "item_in_progress", "too_many_versions",
    "invalid_instruction", "invalid_edit", "nothing_to_change", "crop_not_possible",
    "already_current", "invalid_cursor",
    # Reviews and their recommendations (``review.py``).
    "review_in_progress", "already_reviewed", "too_many_reviews", "already_decided",
]


class GenerationRefused(Exception):
    """``fields`` names the request fields at fault; ``findings`` carries the Feed rules a
    member's own text breaks, so the screen can show each one."""

    def __init__(self, code: GenerationRefusal, fields: tuple[str, ...] = (),
                 findings: tuple[Finding, ...] = ()) -> None:
        super().__init__(code)
        self.code: GenerationRefusal = code
        self.fields = fields
        self.findings = findings


# What a member reads when a slot or a set did not deliver.
FAILURE_MESSAGES = {
    "model_refused": "This could not be made from these details. Change them and try again.",
    "model_output_invalid": "The result could not be used. Try again.",
    "model_gone": "This is not available right now. Try again later.",
    "model_rate_limited": "AdAura is very busy right now. Try again later.",
    "model_quota_exhausted": "AdAura has reached its limit for today. Try again tomorrow.",
    "model_unavailable": "This took too long. Try again later.",
    "not_distinct": "The result was too close to another image.",
    "format_blocked": "The result could not be brought to a Facebook Feed size.",
    "copy_invalid": "The text did not meet the Facebook Feed rules.",
    "ai_budget_reached": "Today's AI limit for this business was reached.",
    "ai_paused": "New images and texts are paused for today. Try again tomorrow.",
    "read_only": "Billing needs attention before anything new can be made.",
    "inputs_changed": "The campaign's inputs changed before this was generated.",
    "storage_unavailable": "The result could not be stored. Try again later.",
    "timed_out": "This took too long. Try again.",
    "attempts_exhausted": "This could not be finished. Try again.",
    "generation_unavailable": "New images and texts are not available right now. Try again later.",
    "urdu_not_supported": "Urdu text cannot be added to pictures right now.",
    "overlay_too_long": "The overlay text is too long for the picture. Use fewer words.",
    "stale_version": "The item changed before this finished. Try again.",
    "not_changed": "The edit made no visible change. Try a different instruction.",
    "version_unavailable": "That version's picture is no longer available.",
    "gone": "This was removed before it could be generated.",
    "unexpected_error": "Something went wrong. Try again.",
}


def failure_message(code: str | None) -> str | None:
    if code is None:
        return None
    return FAILURE_MESSAGES.get(code, "This could not be generated.")


# Request ------------------------------------------------------------------------------------


def _unsafe(text: str) -> bool:
    return any(is_hidden(char) for char in text) or LINK.search(text) is not None


@dataclass(frozen=True)
class SetRequest:
    target_visuals: int
    tones: tuple[str, ...]
    scene: str | None


def check_request(target_visuals: int | None, tones: Sequence[str] | None,
                  scene: str | None) -> SetRequest:
    """The request as it will be stored, or ``invalid_request`` naming the fields."""
    bad: list[str] = []
    target = DEFAULT_VISUALS if target_visuals is None else target_visuals
    if not MIN_VISUALS <= target <= MAX_VISUALS:
        bad.append("target_visuals")
    chosen = tuple(tones or ())
    if (len(chosen) > MAX_TONES or len(set(chosen)) != len(chosen)
            or any(tone not in TONES for tone in chosen)):
        bad.append("tones")
    cleaned = unicodedata.normalize("NFC", " ".join(scene.split())) if scene else None
    if cleaned is not None and (len(cleaned) > MAX_SCENE or _unsafe(cleaned)):
        bad.append("scene")
    if bad:
        raise GenerationRefused("invalid_request", tuple(bad))
    return SetRequest(target, chosen, cleaned or None)


def treatments(target: int, brand_treatment: str | None) -> tuple[Treatment, ...]:
    """One treatment per slot: studio, lifestyle and promotional first (FR-044), then the
    brand's preferred treatment for the fourth and fifth."""
    try:
        preferred = Treatment(brand_treatment) if brand_treatment else Treatment.LIFESTYLE
    except ValueError:
        preferred = Treatment.LIFESTYLE
    base = (Treatment.STUDIO, Treatment.LIFESTYLE, Treatment.PROMOTIONAL)
    return (base + (preferred,) * max(target - len(base), 0))[:target]


def set_fingerprint(*, plan_version_id: UUID, brand_version: int, mode: str,
                    images: Sequence[UUID], primary_image: UUID | None,
                    fitting_id: UUID | None) -> str:
    """Names the campaign state a set is made from. The order of the images matters: the
    first ones are the references the model sees."""
    document = {
        "plan": str(plan_version_id), "brand": brand_version, "mode": mode,
        "images": [str(image) for image in images],
        "primary": str(primary_image) if primary_image else None,
        "fitting": str(fitting_id) if fitting_id else None,
    }
    return hashlib.sha256(json.dumps(document, sort_keys=True).encode()).hexdigest()


@dataclass(frozen=True)
class CampaignState:
    """What a request is judged against, read under the campaign's lock."""

    editable: bool
    stage: str
    mode: str
    plan_version_id: UUID | None  # the plan with a standing G1 approval
    images: tuple[UUID, ...]
    primary_image: UUID | None
    fitting_id: UUID | None  # the accepted fitting that matches the current inputs
    brand_version: int

    @property
    def fingerprint(self) -> str | None:
        if self.plan_version_id is None:
            return None
        return set_fingerprint(plan_version_id=self.plan_version_id,
                               brand_version=self.brand_version, mode=self.mode,
                               images=self.images, primary_image=self.primary_image,
                               fitting_id=self.fitting_id)


def check_can_generate(state: CampaignState) -> str:
    """Whether a set may be asked for now. Returns the fingerprint it will carry."""
    if not state.editable:
        raise GenerationRefused("content_locked")
    if state.stage == STAGE_GENERATING:
        raise GenerationRefused("generation_in_progress")
    if state.plan_version_id is None or state.stage not in REQUEST_STAGES:
        raise GenerationRefused("plan_not_approved")
    if not state.images or state.primary_image is None:
        raise GenerationRefused("inputs_missing")
    if state.mode == "on_model" and state.fitting_id is None:
        raise GenerationRefused("fitting_required")
    fingerprint = state.fingerprint
    assert fingerprint is not None
    return fingerprint


# Outcome ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Outcome:
    status: SetStatus
    stage: str


def outcome(visuals_ready: int, copy_ready: int, *, stale: bool = False) -> Outcome:
    """A set's status and where its campaign goes next. A partial set with a visual and a
    text is still reviewable; one without text waits for a retry."""
    if stale:
        return Outcome(SetStatus.STALE, STAGE_INPUT)
    if visuals_ready == 0:
        return Outcome(SetStatus.FAILED, STAGE_INPUT)
    if visuals_ready >= MIN_VISUALS and copy_ready >= MIN_COPY:
        return Outcome(SetStatus.COMPLETE, STAGE_REVIEW)
    return Outcome(SetStatus.PARTIAL, STAGE_REVIEW if copy_ready >= 1 else STAGE_INPUT)


@dataclass(frozen=True)
class Item:
    id: UUID
    kind: ItemKind
    slot: int
    treatment: Treatment | None
    status: ItemStatus
    attempts: int
    failure_code: str | None
    current_version_id: UUID | None
    revision: int = 1


@dataclass(frozen=True)
class Missing:
    """What "retry missing" would redo: the visual slots that delivered nothing, and the text
    when fewer than two variants exist."""

    visuals: tuple[Item, ...]
    copy: tuple[Item, ...]

    @property
    def nothing(self) -> bool:
        return not self.visuals and not self.copy


_UNDELIVERED = (ItemStatus.FAILED, ItemStatus.BLOCKED)


def ready_count(items: Iterable[Item], kind: ItemKind) -> int:
    return sum(1 for item in items if item.kind is kind and item.status is ItemStatus.READY)


def missing(items: Sequence[Item]) -> Missing:
    visuals = tuple(item for item in items
                    if item.kind is ItemKind.VISUAL and item.status in _UNDELIVERED)
    copy: tuple[Item, ...] = ()
    if ready_count(items, ItemKind.COPY) < MIN_COPY:
        copy = tuple(item for item in items
                     if item.kind is ItemKind.COPY and item.status in _UNDELIVERED)
    return Missing(visuals, copy)


def copy_charged(ready_before: int, ready_after: int) -> bool:
    """The copy set is charged once per set: by the job that first reaches two variants."""
    return ready_before < MIN_COPY <= ready_after


# Distinctness -------------------------------------------------------------------------------


def hamming(first: str, second: str) -> int:
    """Bits that differ between two 64-bit hashes written as 16 hex digits."""
    return (int(first, 16) ^ int(second, 16)).bit_count()


def distinct(candidate: str, siblings: Iterable[str], source: str | None = None,
             threshold: int = MIN_DISTANCE) -> bool:
    """A new picture must differ visibly from every delivered sibling and from the input
    image, so the member is never shown the same picture twice or their own photo back."""
    others = list(siblings)
    if source is not None:
        others.append(source)
    return all(hamming(candidate, other) >= threshold for other in others)


def _normal(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def similar_copy(first: str, second: str) -> bool:
    """Two texts that read the same count as one variant (FR-058)."""
    a, b = _normal(first), _normal(second)
    return a == b or difflib.SequenceMatcher(None, a, b).ratio() > COPY_SIMILARITY


# Keys ---------------------------------------------------------------------------------------


def visual_key(job_id: UUID, slot: int) -> str:
    """The credit hold and the delivered version of one visual slot of one job."""
    return f"{VISUAL_OPERATION}:{job_id}:{slot}"


def copy_credit_key(job_id: UUID) -> str:
    return f"{COPY_OPERATION}:{job_id}"


def copy_key(job_id: UUID, slot: int) -> str:
    """The delivered version of one copy slot of one job."""
    return f"creative.copy:{job_id}:{slot}"


def output_slot(slot: int, attempt: int) -> int:
    """Where a job stores the picture of one attempt at one slot, so a second attempt never
    overwrites the first one's file."""
    return slot * 10 + attempt


def seed_of(job_id: UUID, slot: int, attempt: int) -> int:
    """Stable per job, slot and attempt, inside the range providers accept."""
    digest = hashlib.sha256(f"{job_id}:{slot}:{attempt}".encode()).digest()
    return int.from_bytes(digest[:4], "big") & 0x7FFFFFFF
