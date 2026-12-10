"""Uploaded images and a campaign's creative input (FR-040, D32). Pure: no I/O.

An upload is declared first (type and size), stored by the browser through a signed link, then
checked by a worker that trusts only the bytes. The limits here are the single source for the
API's early refusal, the worker's decision and the tests.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Literal
from uuid import UUID

MAX_BYTES = 10 * 1024 * 1024
MIN_SHORT_SIDE = 600
MAX_SIDE = 10_000
MAX_PIXELS = 40_000_000
PREVIEW_SIDE = 1024
INTENT_TTL = timedelta(minutes=10)
VIEW_TTL_SECONDS = 300
MAX_INPUT_IMAGES = 5
VALIDATOR_VERSION = "image.v1"


class AssetKind(StrEnum):
    PRODUCT = "product"
    MODEL_PHOTO = "model_photo"
    # Written by a worker from a model's output; never uploaded.
    GENERATED = "generated"


# What a member can upload. Generated images are stored apart, under their own prefix.
UPLOAD_KINDS = frozenset({AssetKind.PRODUCT, AssetKind.MODEL_PHOTO})


class AssetStatus(StrEnum):
    PENDING = "pending"
    READY = "ready"
    REJECTED = "rejected"


class ContentType(StrEnum):
    JPEG = "image/jpeg"
    PNG = "image/png"


class Rendition(StrEnum):
    """``original`` is kept but never served or used: it may still carry EXIF and GPS data."""

    ORIGINAL = "original"
    CLEAN = "clean"
    PREVIEW = "preview"


# What a member may ask a view link for.
VIEWABLE = frozenset({Rendition.CLEAN, Rendition.PREVIEW})
EXTENSIONS = {ContentType.JPEG: "jpg", ContentType.PNG: "png"}
_MAGIC = ((b"\xff\xd8\xff", ContentType.JPEG), (b"\x89PNG\r\n\x1a\n", ContentType.PNG))


class RejectionReason(StrEnum):
    UNSUPPORTED_TYPE = "unsupported_type"
    TOO_LARGE = "too_large"
    TOO_SMALL = "too_small"
    TOO_MANY_PIXELS = "too_many_pixels"
    CORRUPT = "corrupt"
    MISSING_UPLOAD = "missing_upload"
    STORAGE_UNAVAILABLE = "storage_unavailable"


REJECTION_MESSAGES = {
    RejectionReason.UNSUPPORTED_TYPE: "Upload a JPG or PNG image.",
    RejectionReason.TOO_LARGE: "The image is larger than 10 MB.",
    RejectionReason.TOO_SMALL: f"The image must be at least {MIN_SHORT_SIDE} pixels on its "
                               "shortest side.",
    RejectionReason.TOO_MANY_PIXELS: "The image has too many pixels. Use one up to "
                                     f"{MAX_SIDE:,} pixels per side and 40 megapixels.",
    RejectionReason.CORRUPT: "The image file is damaged and could not be read.",
    RejectionReason.MISSING_UPLOAD: "No file was uploaded. Upload the image again.",
    RejectionReason.STORAGE_UNAVAILABLE: "The image could not be checked. Upload it again.",
}

RefusalCode = Literal[
    "unsupported_type", "too_large", "not_found", "upload_expired", "upload_used",
    "asset_not_ready", "invalid_images", "invalid_primary", "stale_revision", "content_locked",
    "asset_removed", "generation_in_progress",
]


class AssetRefused(Exception):
    def __init__(self, code: RefusalCode) -> None:
        super().__init__(code)
        self.code: RefusalCode = code


@dataclass(frozen=True)
class Asset:
    id: UUID
    kind: AssetKind
    status: AssetStatus
    rejection_reason: RejectionReason | None
    content_type: ContentType | None
    byte_size: int | None
    width: int | None
    height: int | None
    sha256: str | None
    job_id: UUID | None
    created_at: datetime
    checked_at: datetime | None
    # Set when the stored files were deleted; the row stays as a record.
    removed_at: datetime | None = None


@dataclass(frozen=True)
class Intent:
    asset_id: UUID
    expires_at: datetime
    used_at: datetime | None


def sniff(head: bytes) -> ContentType | None:
    """The type the first bytes prove. A file name or declared type proves nothing."""
    for magic, content_type in _MAGIC:
        if head.startswith(magic):
            return content_type
    return None


def check_declared(content_type: str, byte_size: int) -> ContentType:
    """Refuse an upload before any storage call. The worker checks the real bytes later."""
    try:
        declared = ContentType(content_type)
    except ValueError as error:
        raise AssetRefused("unsupported_type") from error
    if not 0 < byte_size <= MAX_BYTES:
        raise AssetRefused("too_large")
    return declared


def check_dimensions(width: int, height: int) -> RejectionReason | None:
    """Decided from the header, before the image is decoded."""
    if width < 1 or height < 1:
        return RejectionReason.CORRUPT
    if max(width, height) > MAX_SIDE or width * height > MAX_PIXELS:
        return RejectionReason.TOO_MANY_PIXELS
    if min(width, height) < MIN_SHORT_SIDE:
        return RejectionReason.TOO_SMALL
    return None


def object_key(business_id: UUID, asset_id: UUID, rendition: Rendition,
               content_type: ContentType, kind: AssetKind = AssetKind.PRODUCT) -> str:
    """Where a file lives. Built from IDs the server holds; never from a caller's path. The
    preview is always a JPEG. Uploads live under ``a/`` and generated images under ``g/``, so
    nothing a member uploads can be mistaken for model output."""
    if kind is AssetKind.GENERATED and rendition is Rendition.ORIGINAL:
        raise ValueError("a generated image has no original")
    folder = "g" if kind is AssetKind.GENERATED else "a"
    extension = "jpg" if rendition is Rendition.PREVIEW else EXTENSIONS[content_type]
    return f"b/{business_id}/{folder}/{asset_id}/{rendition.value}.{extension}"


def preview_size(width: int, height: int) -> tuple[int, int]:
    """Fit inside PREVIEW_SIDE, never enlarging."""
    longest = max(width, height)
    if longest <= PREVIEW_SIDE:
        return width, height
    scale = PREVIEW_SIDE / longest
    return max(1, round(width * scale)), max(1, round(height * scale))


def check_intent(intent: Intent | None, now: datetime) -> Intent:
    """An intent completes once, within its ten minutes."""
    if intent is None:
        raise AssetRefused("not_found")
    if intent.used_at is not None:
        raise AssetRefused("upload_used")
    if intent.expires_at <= now:
        raise AssetRefused("upload_expired")
    return intent


@dataclass(frozen=True)
class InputImage:
    asset_id: UUID
    position: int
    is_primary: bool


@dataclass(frozen=True)
class CreativeInput:
    campaign_id: UUID
    revision: int
    images: tuple[InputImage, ...]
    updated_at: datetime | None

    @property
    def primary(self) -> UUID | None:
        return next((image.asset_id for image in self.images if image.is_primary), None)


def plan_creative_input(
    asset_ids: list[UUID], primary: UUID, known: dict[UUID, tuple[AssetKind, AssetStatus]]
) -> tuple[InputImage, ...]:
    """The images in the order given. ``known`` holds the caller's own assets only, so an ID
    from another business is simply unknown."""
    if not 1 <= len(asset_ids) <= MAX_INPUT_IMAGES or len(set(asset_ids)) != len(asset_ids):
        raise AssetRefused("invalid_images")
    if primary not in asset_ids:
        raise AssetRefused("invalid_primary")
    for asset_id in asset_ids:
        found = known.get(asset_id)
        if found is None:
            raise AssetRefused("not_found")
        if found != (AssetKind.PRODUCT, AssetStatus.READY):
            raise AssetRefused("asset_not_ready")
    return tuple(InputImage(asset_id, position, asset_id == primary)
                 for position, asset_id in enumerate(asset_ids, start=1))
