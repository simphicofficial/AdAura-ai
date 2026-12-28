"""Models a business can show its garments on (FR-042, D2, D35). Pure: no I/O.

A model is either an uploaded photo of a real person, usable only with a recorded consent, or
an image generated from a short description. The description is the business's own text: it is
checked here and reaches the image model only as data.
"""

import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID

from adaura.domain.creative.assets import AssetKind, AssetStatus

# The statement a member confirms before a photo of a person is used. Changing the wording
# means a new version; a stored consent names the version that was shown.
CONSENT_VERSION = "model-consent.v1"
CONSENT_TEXT = (
    "I confirm that I have the right to use this photo in advertising, that every person "
    "shown in it has agreed to that, and that every person shown is an adult. I understand "
    "AdAura will use the photo to generate images of my products on this person."
)

MAX_NAME = 80
MAX_APPEARANCE = 120
MAX_DIRECTION = 500
# An archived model's files are deleted after this many days. Fittings made with it stay.
PURGE_AFTER_DAYS = 30

_LINK = re.compile(r"(?i)(?:(?:[a-z][a-z0-9+.\-]*)?://|www\.|\b[a-z0-9\-]+\.(?:com|net|org|io|ai|co|pk)\b)")


class ModelSource(StrEnum):
    UPLOADED = "uploaded"
    GENERATED = "generated"


class ModelStatus(StrEnum):
    GENERATING = "generating"
    READY = "ready"
    FAILED = "failed"


class Pose(StrEnum):
    STANDING_FRONT = "standing_front"
    STANDING_THREE_QUARTER = "standing_three_quarter"


POSE_TEXT = {
    Pose.STANDING_FRONT: "standing, facing the camera, full body visible",
    Pose.STANDING_THREE_QUARTER: "standing, turned three-quarters to the camera, full body visible",
}

ModelRefusal = Literal[
    "consent_required", "invalid_name", "invalid_description", "asset_not_usable", "not_found",
    "stale_revision", "model_not_ready", "already_archived",
]

# Why a generation ended without an image, in words for the member.
FAILURE_MESSAGES = {
    "model_refused": "The image model declined this request. Change the description or the "
                     "photos and try again.",
    "model_output_invalid": "The image model returned an image that could not be used. "
                            "Try again.",
    "model_unavailable": "The image model did not answer in time. Try again.",
    "model_rate_limited": "The image model is busy. Try again in a few minutes.",
    "model_quota_exhausted": "AdAura has reached its limit for today. Try again tomorrow.",
    "model_gone": "Image generation is not available right now.",
    "generation_unavailable": "Image generation is not available right now.",
    "ai_budget_reached": "Today's AI limit for this business was reached. Try again tomorrow.",
    "ai_paused": "Image generation is paused for today.",
    "read_only": "Billing needs attention before new images can be generated.",
    "inputs_changed": "The model or the main product image changed. Request a new fitting.",
    "storage_unavailable": "The image could not be stored. Try again.",
    "attempts_exhausted": "The image could not be generated. Try again.",
}


def failure_message(code: str | None) -> str | None:
    if code is None:
        return None
    return FAILURE_MESSAGES.get(code, FAILURE_MESSAGES["attempts_exhausted"])


class ModelRefused(Exception):
    def __init__(self, code: ModelRefusal) -> None:
        super().__init__(code)
        self.code: ModelRefusal = code


@dataclass(frozen=True)
class ModelDescription:
    appearance: str | None
    pose: Pose
    direction: str

    def as_dict(self) -> dict[str, str | None]:
        return {"appearance": self.appearance, "pose": self.pose.value,
                "direction": self.direction}


@dataclass(frozen=True)
class FashionModel:
    id: UUID
    display_name: str
    source: ModelSource
    status: ModelStatus
    asset_id: UUID | None
    description: ModelDescription | None
    failure_code: str | None
    job_id: UUID | None
    archived_at: datetime | None
    revision: int
    created_at: datetime

    @property
    def usable(self) -> bool:
        """Ready, with an image, and not archived: the only models a campaign can use."""
        return (self.status is ModelStatus.READY and self.asset_id is not None
                and self.archived_at is None)


def _unsafe(text: str) -> bool:
    """Control and invisible format characters (zero-width, direction marks) hide text from a
    reviewer; a link has no place in a name or a description."""
    return (any(unicodedata.category(char) in ("Cc", "Cf", "Cs", "Co", "Cn") for char in text)
            or _LINK.search(text) is not None)


def check_consent(statement_version: str, confirmed: bool) -> str:
    """The consent must be an explicit yes to the statement currently shown."""
    if confirmed is not True or statement_version != CONSENT_VERSION:
        raise ModelRefused("consent_required")
    return CONSENT_VERSION


def clean_name(name: str) -> str:
    cleaned = " ".join(name.split())
    if not 1 <= len(cleaned) <= MAX_NAME or _unsafe(cleaned):
        raise ModelRefused("invalid_name")
    return cleaned


def describe(appearance: str | None, pose: str, direction: str) -> ModelDescription:
    """Check what a member typed for a generated model."""
    try:
        chosen = Pose(pose)
    except ValueError as error:
        raise ModelRefused("invalid_description") from error
    look = " ".join(appearance.split()) if appearance is not None else ""
    wanted = " ".join(direction.split())
    if len(look) > MAX_APPEARANCE or not 1 <= len(wanted) <= MAX_DIRECTION:
        raise ModelRefused("invalid_description")
    if _unsafe(look) or _unsafe(wanted):
        raise ModelRefused("invalid_description")
    return ModelDescription(look or None, chosen, wanted)


def check_model_photo(kind: AssetKind | None, status: AssetStatus | None, *, removed: bool,
                      in_use: bool) -> None:
    """The asset behind an uploaded model: a checked model photo no other model uses. An
    unknown ID (or another business's) arrives as ``kind=None``."""
    if (kind is not AssetKind.MODEL_PHOTO or status is not AssetStatus.READY or removed
            or in_use):
        raise ModelRefused("asset_not_usable")


def check_archive(model: FashionModel | None, expected_revision: int) -> FashionModel:
    if model is None:
        raise ModelRefused("not_found")
    if model.archived_at is not None:
        raise ModelRefused("already_archived")
    if model.revision != expected_revision:
        raise ModelRefused("stale_revision")
    return model


def check_selectable(model: FashionModel | None) -> FashionModel:
    """What a campaign may select."""
    if model is None:
        raise ModelRefused("not_found")
    if not model.usable:
        raise ModelRefused("model_not_ready")
    return model
