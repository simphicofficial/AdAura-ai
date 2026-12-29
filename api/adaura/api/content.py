"""What the content routes share: how a stored version reads, and how a refusal reads.

Generation sets (``routes/generations.py``) and studio actions (``routes/studio.py``) return
the same version shape and answer the same refusal codes, so both live here once. A new refusal
code is one row in ``REFUSALS``.

HTTP answers: 404 for anything of another business or campaign, 403 for the role, 422 for a
request whose own values are wrong (the member can fix and resend), 409 for a request that is
fine but cannot be done to the content as it stands now.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel

from adaura.adapters.generations import Version
from adaura.adapters.item_operations import Operation
from adaura.api.errors import ApiError
from adaura.domain.creative.format_rules import PROFILE
from adaura.domain.creative.generation import GenerationRefused, failure_message
from adaura.domain.creative.overlays import COVERAGE_WARNING, coverage
from adaura.domain.creative.studio import is_derivative, will_drop


class CopyOut(BaseModel):
    primary_text: str
    headline: str
    description: str
    hashtags: list[str]
    cta: str
    language: str
    tone: str


class OverlayOut(BaseModel):
    kind: str
    text: str
    # Where a message is placed: top_left, centre or bottom_left. Null for the other kinds.
    spot: str | None


class CropOut(BaseModel):
    # 1:1 or 4:5.
    aspect: str
    # The centre of the window, as shares of the source picture's width and height.
    focus_x: float
    focus_y: float


class FormatCheckOut(BaseModel):
    profile: str
    # passed, repaired or blocked.
    outcome: str
    findings: list[dict[str, Any]]


class VersionOut(BaseModel):
    id: UUID
    number: int
    # generated, repaired, regenerated, instructed, recommendation, cropped, overlay, edited
    # or restored.
    origin: str
    parent_version_id: UUID | None
    # A visual: read the picture through GET /v1/assets/{asset_id}/view.
    asset_id: UUID | None
    width: int | None
    height: int | None
    aspect: str | None
    copy_text: CopyOut | None
    overlays: list[OverlayOut]
    crop: CropOut | None
    # Drawn by AdAura's code from another picture: it carries a crop or an overlay.
    derivative: bool
    # Advice only: the overlays cover more than a fifth of the picture.
    overlay_coverage_high: bool
    format_check: FormatCheckOut | None
    # The member whose request made it.
    created_by: UUID | None
    created_at: datetime


class OperationOut(BaseModel):
    """The newest studio action on an item."""

    id: UUID
    # regenerate, instruct, recommendation, crop, overlay, restore or edit.
    action: str
    # running, done or failed.
    status: str
    failure_code: str | None
    failure_message: str | None
    job_id: UUID
    created_at: datetime
    finished_at: datetime | None


def version_out(version: Version) -> VersionOut:
    high = (version.width is not None and version.height is not None
            and coverage(version.overlays, version.width, version.height) > COVERAGE_WARNING)
    check = (FormatCheckOut(profile=PROFILE, outcome=version.check_outcome,
                            findings=list(version.check_findings))
             if version.check_outcome else None)
    crop = version.crop
    return VersionOut(
        id=version.id, number=version.number, origin=version.origin,
        parent_version_id=version.parent_version_id, asset_id=version.asset_id,
        width=version.width, height=version.height, aspect=version.aspect,
        copy_text=CopyOut(**version.copy) if version.copy is not None else None,
        overlays=[OverlayOut(kind=o.kind.value, text=o.text, spot=o.spot)
                  for o in version.overlays],
        crop=CropOut(aspect=crop.aspect, focus_x=crop.x, focus_y=crop.y) if crop else None,
        derivative=is_derivative(version), overlay_coverage_high=high,
        format_check=check, created_by=version.created_by, created_at=version.created_at)


def operation_out(operation: Operation) -> OperationOut:
    return OperationOut(
        id=operation.id, action=operation.action.value, status=operation.status,
        failure_code=operation.failure_code,
        failure_message=failure_message(operation.failure_code), job_id=operation.job_id,
        created_at=operation.created_at, finished_at=operation.finished_at)


def dropped_by_a_new_picture(version: Version | None) -> list[str]:
    """What a paid new picture would not carry over from this version. The screen must ask
    before the member pays when this is not empty (UI-CONTRACT)."""
    return list(will_drop(version)) if version is not None and version.asset_id else []


REFUSALS: dict[str, tuple[int, str]] = {
    "not_found": (404, "That item is not available."),
    "forbidden": (403, "Your role does not allow this."),
    "stale_revision": (409, "This changed since you loaded it. Reload and try again."),
    "invalid_request": (422, "Check the values sent with this request."),
    "plan_not_approved": (409, "Approve the campaign plan before generating content."),
    "inputs_missing": (409, "Add product images and choose the main one first."),
    "fitting_required": (409, "Accept a fitting of the product on the model first."),
    "generation_in_progress": (409, "Content is already being generated for this campaign."),
    "content_locked": (409, "The campaign's content can no longer be changed."),
    "set_stale": (409, "The campaign changed after this was generated. Generate a new set."),
    "set_not_delivered": (409, "This set delivered nothing to change. Generate a new set."),
    "nothing_missing": (409, "Everything in this set was delivered."),
    "not_a_visual": (422, "This can only be done to a visual."),
    "not_a_text": (422, "This can only be done to a text."),
    "item_not_ready": (409, "This item has nothing to change yet."),
    "item_in_progress": (409, "This is still being worked on. Try again when it is done."),
    "stale_version": (409, "This changed since you loaded it. Reload and try again."),
    "too_many_versions": (409, "This item has reached its limit of 50 versions."),
    "invalid_overlay": (422, "Use plain words without links for the text on the picture."),
    "invalid_instruction": (422, "Write the change in 3 to 300 characters, without links."),
    "invalid_edit": (422, "The text does not fit Facebook Feed. Check the findings."),
    "nothing_to_change": (409, "That is what the item already shows."),
    "crop_not_possible": (409, "This picture is too small to crop to that shape."),
    "already_current": (409, "The item already shows that version."),
    "invalid_cursor": (422, "The page cursor is not valid. Start from the first page."),
    "review_in_progress": (409, "This is being reviewed now. Try again when it is done."),
    "already_reviewed": (409, "This version already has its review."),
    "too_many_reviews": (409, "This version has reached its limit of 5 reviews."),
    "already_decided": (409, "This recommendation was already accepted or rejected."),
}


def refused(refusal: GenerationRefused) -> ApiError:
    status, message = REFUSALS[refusal.code]
    extra: dict[str, Any] = {}
    if refusal.fields:
        extra["fields"] = list(refusal.fields)
    if refusal.findings:
        extra["findings"] = [finding.to_payload() for finding in refusal.findings]
    return ApiError(status, refusal.code, message, extra=extra)


def not_found() -> ApiError:
    return refused(GenerationRefused("not_found"))
