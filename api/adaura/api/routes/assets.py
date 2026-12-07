"""Image uploads (product images and model photos) and a campaign's creative input (FR-040,
FR-042, D32).

The API never receives image bytes. It issues a signed upload link, queues the check, and
issues short view links for the checked copies. Every ID is resolved inside the caller's
business; another business's asset or campaign is a plain 404.
"""

import logging
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.assets import AssetStore
from adaura.adapters.storage import StorageError
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import (
    EDITORS,
    READS,
    WRITES,
    WritableMember,
    run_idempotent,
)
from adaura.api.errors import ApiError
from adaura.domain.creative.assets import (
    MAX_BYTES,
    MAX_INPUT_IMAGES,
    REJECTION_MESSAGES,
    Asset,
    AssetKind,
    AssetRefused,
    AssetStatus,
    ContentType,
    CreativeInput,
    RejectionReason,
    Rendition,
)
from adaura.domain.identity.roles import Capability, can

log = logging.getLogger(__name__)
router = APIRouter(prefix="/v1", tags=["assets"])

CurrentMember = Annotated[Member, Depends(current_member)]


class AssetOut(BaseModel):
    id: UUID
    kind: AssetKind
    status: AssetStatus
    rejection_reason: RejectionReason | None
    rejection_message: str | None
    content_type: ContentType | None
    byte_size: int | None
    width: int | None
    height: int | None
    job_id: UUID | None
    created_at: datetime
    checked_at: datetime | None
    # Set when the stored files were deleted; such an image has no view link.
    removed_at: datetime | None = None


class UploadIntentRequest(BaseModel):
    content_type: Annotated[str, Field(max_length=100)]
    byte_size: Annotated[int, Field(ge=0)]
    # What the image is for. A model photo can only become a model, with a recorded consent.
    kind: Literal["product", "model_photo"] = "product"


class UploadTarget(BaseModel):
    """Send the file bytes with this method and these headers. The link accepts one new file."""

    url: str
    method: Literal["PUT"] = "PUT"
    headers: dict[str, str]


class UploadIntentOut(BaseModel):
    asset: AssetOut
    upload: UploadTarget
    expires_at: datetime
    max_bytes: int = MAX_BYTES


class CompleteOut(BaseModel):
    asset: AssetOut
    job_id: UUID


class AssetsResponse(BaseModel):
    assets: list[AssetOut]
    can_upload: bool


class ViewOut(BaseModel):
    url: str
    expires_in: int


class InputImageOut(BaseModel):
    asset_id: UUID
    position: int
    is_primary: bool


class CreativeInputOut(BaseModel):
    campaign_id: UUID
    revision: int
    images: list[InputImageOut]
    primary_asset_id: UUID | None
    max_images: int = MAX_INPUT_IMAGES
    updated_at: datetime | None
    can_edit: bool


class SaveCreativeInputRequest(BaseModel):
    # The order given is the order kept. The list limits repeat the database's own.
    asset_ids: list[UUID] = Field(min_length=1, max_length=MAX_INPUT_IMAGES)
    primary_asset_id: UUID
    expected_revision: Annotated[int, Field(ge=0)]


_REFUSALS: dict[str, tuple[int, str]] = {
    "unsupported_type": (422, "Upload a JPG or PNG image."),
    "too_large": (422, "The image must be 10 MB or smaller."),
    "not_found": (404, "That item is not available."),
    "upload_expired": (409, "The upload took too long. Start the upload again."),
    "upload_used": (409, "This upload was already completed."),
    "asset_not_ready": (409, "The image is still being checked or was rejected."),
    "invalid_images": (422, "Choose 1 to 5 different checked product images."),
    "invalid_primary": (422, "The main image must be one of the chosen images."),
    "stale_revision": (409, "The images changed since you loaded them. Reload and try again."),
    "content_locked": (409, "The campaign's content can no longer be changed."),
    "asset_removed": (404, "This image was deleted."),
    "generation_in_progress": (409, "Content is being generated for this campaign. "
                                     "Change this when it is ready."),
}
STORAGE_MESSAGE = "File storage is not available right now. Try again in a moment."


def _store(request: Request) -> AssetStore:
    store: AssetStore | None = getattr(request.app.state, "assets", None)
    if store is None:
        raise ApiError(503, "storage_unavailable", STORAGE_MESSAGE)
    return store


def _refused(refusal: AssetRefused, *, input_error: bool = False) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    # A list naming an unchecked image is a bad request for that list, not a conflict.
    if input_error and refusal.code == "asset_not_ready":
        status = 422
    extra: dict[str, Any] = {}
    if refusal.code in ("unsupported_type", "too_large"):
        field = "content_type" if refusal.code == "unsupported_type" else "byte_size"
        extra["field_errors"] = {field: message}
    return ApiError(status, refusal.code, message, extra=extra)


def _storage_down(error: StorageError) -> ApiError:
    log.warning("storage call failed: %s", type(error).__name__)
    return ApiError(503, "storage_unavailable", STORAGE_MESSAGE, {"Retry-After": "5"})


def _out(asset: Asset) -> AssetOut:
    return AssetOut(
        id=asset.id,
        kind=asset.kind,
        status=asset.status,
        rejection_reason=asset.rejection_reason,
        rejection_message=(REJECTION_MESSAGES[asset.rejection_reason]
                           if asset.rejection_reason else None),
        content_type=asset.content_type,
        byte_size=asset.byte_size,
        width=asset.width,
        height=asset.height,
        job_id=asset.job_id,
        created_at=asset.created_at,
        checked_at=asset.checked_at,
        removed_at=asset.removed_at,
    )


def _input_out(found: CreativeInput, member: Member) -> CreativeInputOut:
    return CreativeInputOut(
        campaign_id=found.campaign_id,
        revision=found.revision,
        images=[InputImageOut(asset_id=i.asset_id, position=i.position, is_primary=i.is_primary)
                for i in found.images],
        primary_asset_id=found.primary,
        updated_at=found.updated_at,
        can_edit=can(member.role, Capability.EDIT_BRAND_AND_DRAFTS),
    )


@router.post("/assets/upload-intents", response_model=UploadIntentOut, status_code=201,
             dependencies=WRITES + EDITORS)
async def create_upload_intent(
    request: Request, intent: UploadIntentRequest, member: WritableMember
) -> JSONResponse:
    """Start an upload. The answer holds the link to send the file to; it lasts ten minutes."""
    store = _store(request)

    async def handler() -> tuple[int, UploadIntentOut]:
        try:
            ticket = await store.create_intent(member, intent.content_type, intent.byte_size,
                                               AssetKind(intent.kind))
        except AssetRefused as refusal:
            raise _refused(refusal) from refusal
        except StorageError as error:
            raise _storage_down(error) from error
        return 201, UploadIntentOut(
            asset=_out(ticket.asset),
            upload=UploadTarget(url=ticket.upload_url,
                                headers={"Content-Type": ticket.content_type.value}),
            expires_at=ticket.expires_at,
        )

    return await run_idempotent(request, member, "assets.create_upload_intent", intent, handler)


@router.post("/assets/{asset_id}/complete", response_model=CompleteOut, status_code=202,
             dependencies=WRITES + EDITORS)
async def complete_upload(
    request: Request, asset_id: UUID, member: WritableMember
) -> JSONResponse:
    """Say the file was sent. The image is then checked in the background (see the job)."""
    store = _store(request)

    async def handler() -> tuple[int, CompleteOut]:
        try:
            asset = await store.complete(member, asset_id)
        except AssetRefused as refusal:
            raise _refused(refusal) from refusal
        assert asset.job_id is not None
        return 202, CompleteOut(asset=_out(asset), job_id=asset.job_id)

    return await run_idempotent(request, member, "assets.complete_upload",
                                {"asset_id": str(asset_id)}, handler)


@router.get("/assets", response_model=AssetsResponse, dependencies=READS)
async def list_assets(
    request: Request,
    member: CurrentMember,
    status: AssetStatus | None = None,
    kind: AssetKind | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AssetsResponse:
    """The business's images, newest first. Without ``kind`` the list holds uploads only
    (product images and model photos); generated images are listed with ``kind=generated``."""
    assets = await _store(request).recent(member, status, limit, kind)
    return AssetsResponse(assets=[_out(a) for a in assets],
                          can_upload=can(member.role, Capability.EDIT_BRAND_AND_DRAFTS))


@router.get("/assets/{asset_id}", response_model=AssetOut, dependencies=READS)
async def get_asset(request: Request, asset_id: UUID, member: CurrentMember) -> AssetOut:
    asset = await _store(request).get(member, asset_id)
    if asset is None:
        raise _refused(AssetRefused("not_found"))
    return _out(asset)


@router.get("/assets/{asset_id}/view", response_model=ViewOut, dependencies=READS)
async def view_asset(
    request: Request,
    asset_id: UUID,
    member: CurrentMember,
    rendition: Literal["preview", "clean"] = "preview",
) -> ViewOut:
    """A link to the checked image that works for five minutes. The original is never served,
    and an image whose files were deleted has no link."""
    try:
        link = await _store(request).view(member, asset_id, Rendition(rendition))
    except AssetRefused as refusal:
        raise _refused(refusal) from refusal
    except StorageError as error:
        raise _storage_down(error) from error
    return ViewOut(url=link.url, expires_in=link.expires_in)


@router.get("/campaigns/{campaign_id}/creative-input", response_model=CreativeInputOut,
            dependencies=READS)
async def get_creative_input(
    request: Request, campaign_id: UUID, member: CurrentMember
) -> CreativeInputOut:
    try:
        found = await _store(request).creative_input(member, campaign_id)
    except AssetRefused as refusal:
        raise _refused(refusal) from refusal
    return _input_out(found, member)


@router.put("/campaigns/{campaign_id}/creative-input", response_model=CreativeInputOut,
            dependencies=WRITES + EDITORS)
async def save_creative_input(
    request: Request, campaign_id: UUID, change: SaveCreativeInputRequest,
    member: WritableMember,
) -> CreativeInputOut:
    """Replace the campaign's product images. ``expected_revision`` is 0 for the first save."""
    try:
        saved = await _store(request).save_creative_input(
            member, campaign_id, change.asset_ids, change.primary_asset_id,
            change.expected_revision)
    except AssetRefused as refusal:
        raise _refused(refusal, input_error=True) from refusal
    except psycopg.errors.Error as error:
        # The database's own rules, reached only by a race the campaign lock should prevent.
        if error.sqlstate == "AD006":
            raise _refused(AssetRefused("content_locked")) from error
        if error.sqlstate in ("23514", "23505", "23503"):
            raise _refused(AssetRefused("invalid_images")) from error
        raise
    return _input_out(saved, member)
