"""Actions on one delivered item, and the content history (FR-048, FR-049, FR-062 to FR-065,
FR-094; D43).

Every action is the same request: the item, the number of the version the member is looking
at, and the action's own values. ``_start`` is the one handler behind all of them. It answers
202 with the job that will make the new version; nothing is overwritten, the earlier version
stays in the history.

* Paid (a model is called, credits are held first): ``regenerate``, ``instruct``. The price is
  ``GET /v1/billing/quote`` for ``creative.item_regenerate``, ``creative.copy_regenerate`` or
  ``creative.item_edit``; send its ``rate_version`` so a changed rate is refused, not charged.
* Free (AdAura's own code): ``crop``, ``overlays``, ``restore``, ``edit``.

A paid new picture does not carry the overlay and crop of the one it replaces. The item's
``will_drop`` says so before the click and the answer's ``dropped`` after it.

History reads are open to every member and work in any campaign state, for stale sets too.
"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.studio import HISTORY_PAGE, MAX_HISTORY_PAGE, HistoryEntry
from adaura.adapters.tenancy import Member
from adaura.api.actions import ActionOut, begin_action, studio_store
from adaura.api.content import VersionOut, not_found, refused, version_out
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import (
    EDITORS,
    FREE_EDITS,
    GENERATIONS,
    READS,
    WritableMember,
    run_idempotent,
)
from adaura.domain.campaigns.campaigns import CampaignRefused, decode_cursor, encode_cursor
from adaura.domain.creative.generation import GenerationRefused, ItemKind, SetStatus
from adaura.domain.creative.studio import Action

router = APIRouter(prefix="/v1", tags=["studio"])

CurrentMember = Annotated[Member, Depends(current_member)]
ITEM = "/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}"


class ActionRequest(BaseModel):
    # The number of the version the member is looking at. Another one answers 409.
    expected_version: Annotated[int, Field(ge=1)]


class PaidActionRequest(ActionRequest):
    # From the quote. When sent, a changed rate is refused, not charged.
    rate_version: Annotated[int | None, Field(ge=1)] = None


class RegenerateRequest(PaidActionRequest):
    # A text only: one of the eight tones. Left out, the text keeps its tone.
    tone: Annotated[str | None, Field(max_length=40)] = None
    # A text only: what the new one should say, in the member's words. 3 to 600 characters, no
    # links.
    guidance: Annotated[str | None, Field(max_length=2000)] = None


class InstructRequest(PaidActionRequest):
    # What to change in the picture, in the member's words: 3 to 300 characters, no links.
    instruction: Annotated[str, Field(max_length=2000)]


class CropRequest(ActionRequest):
    # 1:1 or 4:5. The shape of the picture the model made removes the crop.
    aspect: Annotated[str, Field(max_length=10)]
    # The centre of the window, as shares (0 to 1) of the picture. The middle when left out.
    focus_x: float | None = None
    focus_y: float | None = None


class OverlayRequest(ActionRequest):
    # discount, limited_offer, cta, message, or none to take the text off the picture. A message
    # and the three others replace each other.
    kind: Annotated[str, Field(max_length=30)]
    # For a discount without its own text: 1 to 90.
    percent: int | None = None
    # The member's own wording, up to 40 characters. It replaces the default. A message needs
    # it, up to 55 characters.
    text: Annotated[str | None, Field(max_length=400)] = None
    # Where a message is placed: top_left, centre or bottom_left.
    spot: Annotated[str | None, Field(max_length=20)] = None


class RestoreRequest(ActionRequest):
    # Any earlier version of this item.
    version_id: UUID


class EditRequest(ActionRequest):
    """A field left out keeps its value. The language and the tone are not editable."""

    primary_text: Annotated[str | None, Field(max_length=5000)] = None
    headline: Annotated[str | None, Field(max_length=1000)] = None
    description: Annotated[str | None, Field(max_length=1000)] = None
    hashtags: Annotated[list[Annotated[str, Field(max_length=200)]] | None,
                        Field(max_length=30)] = None
    cta: Annotated[str | None, Field(max_length=40)] = None


class HistoryEntryOut(BaseModel):
    version: VersionOut
    item_id: UUID
    kind: ItemKind
    slot: int
    set_id: UUID
    set_status: SetStatus
    # The version its item shows now.
    shown: bool
    # Its set was made from the campaign as it stands now. Only then can it be restored.
    current: bool
    # The action that made it; null for a version a generation set delivered.
    action: Action | None
    operation_id: UUID | None


class ItemHistoryOut(BaseModel):
    item_id: UUID
    # Newest first.
    versions: list[HistoryEntryOut]


class ContentHistoryOut(BaseModel):
    campaign_id: UUID
    # Newest first, across every set of the campaign.
    versions: list[HistoryEntryOut]
    # Send it back as ``cursor`` for the next page; null on the last one.
    next_cursor: str | None


async def _start(request: Request, member: Member, action: Action, campaign_id: UUID,
                 set_id: UUID, item_id: UUID, wanted: ActionRequest) -> JSONResponse:
    """Begin any action. The body's own values go to the planner as they are; the price gate
    is built only when the action turns out to be paid."""
    store = studio_store(request)
    rate_version: int | None = getattr(wanted, "rate_version", None)
    args: dict[str, Any] = wanted.model_dump(exclude={"expected_version", "rate_version"})

    async def handler() -> tuple[int, ActionOut]:
        return 202, await begin_action(
            request, action, rate_version,
            lambda gate: store.start(member, campaign_id, set_id, item_id, action, args,
                                     wanted.expected_version, gate))

    payload = {"campaign_id": str(campaign_id), "set_id": str(set_id),
               "item_id": str(item_id), **wanted.model_dump()}
    return await run_idempotent(request, member, f"studio.{action.value}", payload, handler)


@router.post(f"{ITEM}/regenerate", response_model=ActionOut, status_code=202,
             dependencies=GENERATIONS + EDITORS)
async def regenerate_item(request: Request, campaign_id: UUID, set_id: UUID, item_id: UUID,
                          wanted: RegenerateRequest, member: WritableMember) -> JSONResponse:
    """Make one visual or one text again; the other items are not touched (FR-049, FR-063).
    Paid: 0 is charged when nothing usable comes back."""
    return await _start(request, member, Action.REGENERATE, campaign_id, set_id, item_id,
                        wanted)


@router.post(f"{ITEM}/instruct", response_model=ActionOut, status_code=202,
             dependencies=GENERATIONS + EDITORS)
async def instruct_item(request: Request, campaign_id: UUID, set_id: UUID, item_id: UUID,
                        wanted: InstructRequest, member: WritableMember) -> JSONResponse:
    """Change a visual by a written instruction. Paid: 0 is charged when the picture comes
    back unchanged or as a near-copy of another one."""
    return await _start(request, member, Action.INSTRUCT, campaign_id, set_id, item_id, wanted)


@router.post(f"{ITEM}/crop", response_model=ActionOut, status_code=202,
             dependencies=FREE_EDITS + EDITORS)
async def crop_item(request: Request, campaign_id: UUID, set_id: UUID, item_id: UUID,
                    wanted: CropRequest, member: WritableMember) -> JSONResponse:
    """Crop a visual to 1:1 or 4:5 around a focus point. Free. Always cut from the picture the
    model made, with the overlays the item shows, so cropping twice never stacks."""
    return await _start(request, member, Action.CROP, campaign_id, set_id, item_id, wanted)


@router.post(f"{ITEM}/overlays", response_model=ActionOut, status_code=202,
             dependencies=FREE_EDITS + EDITORS)
async def add_item_overlay(request: Request, campaign_id: UUID, set_id: UUID, item_id: UUID,
                           wanted: OverlayRequest, member: WritableMember) -> JSONResponse:
    """Draw a discount, limited-offer or call-to-action overlay on a visual. Free. The result
    is a new version of that visual; the earlier one stays readable."""
    return await _start(request, member, Action.OVERLAY, campaign_id, set_id, item_id, wanted)


@router.post(f"{ITEM}/restore", response_model=ActionOut, status_code=202,
             dependencies=FREE_EDITS + EDITORS)
async def restore_item(request: Request, campaign_id: UUID, set_id: UUID, item_id: UUID,
                       wanted: RestoreRequest, member: WritableMember) -> JSONResponse:
    """Bring back any earlier version of an item as a new version (FR-065). Free."""
    return await _start(request, member, Action.RESTORE, campaign_id, set_id, item_id, wanted)


@router.post(f"{ITEM}/edit", response_model=ActionOut, status_code=202,
             dependencies=FREE_EDITS + EDITORS)
async def edit_item(request: Request, campaign_id: UUID, set_id: UUID, item_id: UUID,
                    wanted: EditRequest, member: WritableMember) -> JSONResponse:
    """Change a text by hand (FR-062). Free. A text that breaks a Facebook Feed rule answers
    422 with every finding and nothing is stored."""
    return await _start(request, member, Action.EDIT, campaign_id, set_id, item_id, wanted)


def _entry_out(entry: HistoryEntry) -> HistoryEntryOut:
    return HistoryEntryOut(
        version=version_out(entry.version), item_id=entry.version.item_id, kind=entry.kind,
        slot=entry.slot, set_id=entry.set_id, set_status=entry.set_status, shown=entry.shown,
        current=entry.current, action=entry.action, operation_id=entry.operation_id)


@router.get(f"{ITEM}/history", response_model=ItemHistoryOut, dependencies=READS)
async def get_item_history(request: Request, campaign_id: UUID, set_id: UUID, item_id: UUID,
                           member: CurrentMember) -> ItemHistoryOut:
    """Every version of one item, newest first: where it came from, who asked for it and its
    Facebook Feed format check."""
    entries = await studio_store(request).history(member, campaign_id, set_id, item_id)
    if entries is None:
        raise not_found()
    return ItemHistoryOut(item_id=item_id, versions=[_entry_out(entry) for entry in entries])


@router.get("/campaigns/{campaign_id}/content-history", response_model=ContentHistoryOut,
            dependencies=READS)
async def get_content_history(
    request: Request, campaign_id: UUID, member: CurrentMember,
    cursor: Annotated[str | None, Query(max_length=400)] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_HISTORY_PAGE)] = HISTORY_PAGE,
) -> ContentHistoryOut:
    """Every version the campaign ever held, across all its sets, one page at a time. Stale
    sets are included, and it reads the same in every campaign state (FR-065, FR-094)."""
    try:
        after = decode_cursor(cursor) if cursor else None
    except CampaignRefused as refusal:
        raise refused(GenerationRefused("invalid_cursor")) from refusal
    page = await studio_store(request).content_history(member, campaign_id, after, limit)
    if page is None:
        raise not_found()
    return ContentHistoryOut(
        campaign_id=campaign_id, versions=[_entry_out(entry) for entry in page.entries],
        next_cursor=encode_cursor(page.next_cursor) if page.next_cursor else None)
