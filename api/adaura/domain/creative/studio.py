"""Studio actions on one delivered item (FR-048, FR-049, FR-062 to FR-065, D38, D43). Pure:
no I/O.

A member can do seven things to an item: ask for a new one, change a picture by instruction,
accept a review's recommendation, crop, add an overlay, restore an earlier version and edit a
text by hand. They are one pipeline, not seven. This module is its single description:

* ``ROUTES`` says which work an action means for a visual and for a text;
* ``WORKS`` says what each work costs and how its job reads in the job list;
* ``ORIGINS`` says how the version it makes is labelled in the history;
* ``plan_action`` turns a request into the parameters the worker needs, or refuses it.

The API start method, the worker runner and the routes read these tables, so a new action is
a row here plus its planner, never a new code path.

What must stay true:

* Every action makes a new version. Nothing is overwritten (FR-065, FR-094).
* A paid work (``operation`` set) may call a model, at most ``ATTEMPTS`` counted times. A free
  work never does: code decides a crop, an overlay, a restore and a manual edit.
* A picture is always drawn again from its source, the version without crop and overlays,
  so drawing twice never stacks (``source_of``).
* A paid new picture is clean: the crop and overlays of the version it replaces are not
  carried over (``will_drop``). The caller must tell the member before they pay.
"""

import math
import unicodedata
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from enum import StrEnum
from typing import Any, Protocol
from uuid import UUID

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import CTAS, LINK, SIZES, Copy, check_copy, is_hidden
from adaura.domain.creative.generation import (
    SLOT_ATTEMPTS,
    TONES,
    GenerationRefusal,
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    SetStatus,
)
from adaura.domain.creative.overlays import Overlay, OverlayRefused, build, merge

MIN_INSTRUCTION = 3
MAX_INSTRUCTION = 300
MAX_GUIDANCE = 600
# A reviewer's suggestion is cut to this before it is stored or sent to a model.
MAX_SUGGESTION = 200
# Versions one item may hold. It bounds free actions, each of which costs AdAura a review.
MAX_VERSIONS = 50
# Model calls that count against one paid action, as for a slot of a set.
ATTEMPTS = SLOT_ATTEMPTS
# Mean difference per colour channel (0 to 255) between two small copies of a picture. Below
# it an instruction edit returned the picture it was given. A working value, to be tuned on
# real edits: the perceptual hash cannot be used here, because it ignores an even change such
# as "make the background darker".
MIN_CHANGE = 2.0


class Action(StrEnum):
    """What a member asks for. Stored on the operation row; the database checks the same
    list."""

    REGENERATE = "regenerate"
    INSTRUCT = "instruct"
    RECOMMENDATION = "recommendation"
    CROP = "crop"
    OVERLAY = "overlay"
    RESTORE = "restore"
    EDIT = "edit"


class Work(StrEnum):
    """What the worker does. Several actions can mean the same work."""

    NEW_VISUAL = "new_visual"
    EDIT_VISUAL = "edit_visual"
    WRITE_COPY = "write_copy"
    CROP = "crop"
    OVERLAY = "overlay"
    RESTORE = "restore"
    EDIT_COPY = "edit_copy"


@dataclass(frozen=True)
class WorkSpec:
    # The rate the work is priced by. None is free, and a free work makes no model call.
    operation: str | None
    # The job's line in the job list (FR-124), and what the member reads when it is done.
    description: str
    done: str

    @property
    def paid(self) -> bool:
        return self.operation is not None


WORKS: dict[Work, WorkSpec] = {
    Work.NEW_VISUAL: WorkSpec("creative.item_regenerate", "Regenerate a visual",
                              "The new visual is ready."),
    Work.EDIT_VISUAL: WorkSpec("creative.item_edit", "Edit a visual",
                               "The edited visual is ready."),
    Work.WRITE_COPY: WorkSpec("creative.copy_regenerate", "Rewrite a text",
                              "The new text is ready."),
    Work.CROP: WorkSpec(None, "Crop a visual", "The visual was cropped."),
    Work.OVERLAY: WorkSpec(None, "Add an overlay", "The text on the picture was updated."),
    Work.RESTORE: WorkSpec(None, "Restore a version", "The version was restored."),
    Work.EDIT_COPY: WorkSpec(None, "Apply a text edit", "The text was updated."),
}
# Every rate a studio action can be priced by, for the quote endpoint.
PAID_OPERATIONS = frozenset(spec.operation for spec in WORKS.values() if spec.operation)

# The work an action means for each kind of item. A pair that is missing is refused.
ROUTES: dict[tuple[Action, ItemKind], Work] = {
    (Action.REGENERATE, ItemKind.VISUAL): Work.NEW_VISUAL,
    (Action.REGENERATE, ItemKind.COPY): Work.WRITE_COPY,
    (Action.INSTRUCT, ItemKind.VISUAL): Work.EDIT_VISUAL,
    (Action.CROP, ItemKind.VISUAL): Work.CROP,
    (Action.OVERLAY, ItemKind.VISUAL): Work.OVERLAY,
    (Action.RESTORE, ItemKind.VISUAL): Work.RESTORE,
    (Action.RESTORE, ItemKind.COPY): Work.RESTORE,
    (Action.EDIT, ItemKind.COPY): Work.EDIT_COPY,
}
# An accepted recommendation does the work its kind names, on the item it was written for.
RECOMMENDED: dict[str, tuple[ItemKind, Work]] = {
    "instruct": (ItemKind.VISUAL, Work.EDIT_VISUAL),
    "regenerate": (ItemKind.VISUAL, Work.NEW_VISUAL),
    "rewrite": (ItemKind.COPY, Work.WRITE_COPY),
}
# How the version an action makes is labelled in the history.
ORIGINS: dict[Action, str] = {
    Action.REGENERATE: "regenerated",
    Action.INSTRUCT: "instructed",
    Action.RECOMMENDATION: "recommendation",
    Action.CROP: "cropped",
    Action.OVERLAY: "overlay",
    Action.RESTORE: "restored",
    Action.EDIT: "edited",
}
# The works that give a clean picture, dropping the crop and overlays of the one replaced.
_CLEAN_PICTURE = frozenset({Work.NEW_VISUAL, Work.EDIT_VISUAL})
_WRONG_KIND: dict[ItemKind, GenerationRefusal] = {
    ItemKind.VISUAL: "not_a_text", ItemKind.COPY: "not_a_visual"}


def work_for(action: Action, kind: ItemKind, recommended: str | None = None) -> Work:
    """The work an action means for an item of this kind, or the refusal naming what the
    action needs instead."""
    if action is Action.RECOMMENDATION:
        wanted = RECOMMENDED.get(recommended or "")
        if wanted is None:
            raise GenerationRefused("invalid_request", ("kind",))
        if wanted[0] is not kind:
            raise GenerationRefused(_WRONG_KIND[kind])
        return wanted[1]
    work = ROUTES.get((action, kind))
    if work is None:
        raise GenerationRefused(_WRONG_KIND[kind])
    return work


def operation_key(job_id: UUID) -> str:
    """One job makes one version under one credit hold, so all three share this key."""
    return f"creative.item:{job_id}"


# Crop ---------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Crop:
    """A window of an allowed ratio, placed by a focus point given as shares of the width
    and the height."""

    aspect: str
    x: float = 0.5
    y: float = 0.5

    def to_payload(self) -> dict[str, Any]:
        return {"aspect": self.aspect, "x": self.x, "y": self.y}

    @staticmethod
    def from_payload(payload: Mapping[str, Any]) -> "Crop":
        return Crop(str(payload["aspect"]), float(payload["x"]), float(payload["y"]))


def _share(value: Any) -> float:
    """A focus point outside the picture is moved inside rather than refused."""
    try:
        number = 0.5 if value is None else float(value)
    except (TypeError, ValueError):
        number = 0.5
    if not math.isfinite(number):
        number = 0.5
    return round(min(max(number, 0.0), 1.0), 4)


def crop_of(aspect: Any, x: Any = None, y: Any = None) -> Crop:
    if aspect not in SIZES:
        raise GenerationRefused("invalid_request", ("aspect",))
    return Crop(str(aspect), _share(x), _share(y))


Box = tuple[int, int, int, int]


def crop_box(width: int, height: int, crop: Crop | None) -> Box | None:
    """The window (left, top, right, bottom) a crop cuts from a picture: the largest one of
    its ratio, centred on the focus point and never leaving the picture. None means the whole
    picture. A window smaller than the Feed size of its ratio is refused, because filling the
    size would mean enlarging: 4:5 can become 1:1, but 1:1 cannot become 4:5."""
    if crop is None:
        return None
    target = SIZES.get(crop.aspect)
    if target is None or width <= 0 or height <= 0:
        raise GenerationRefused("invalid_request", ("aspect",))
    ratio = target[0] / target[1]
    if width / height > ratio:
        window = (min(round(height * ratio), width), height)
    else:
        window = (width, min(round(width / ratio), height))
    if window == (width, height):
        return None
    if window[0] < target[0] or window[1] < target[1]:
        raise GenerationRefused("crop_not_possible")
    left = min(max(round(crop.x * width - window[0] / 2), 0), width - window[0])
    top = min(max(round(crop.y * height - window[1] / 2), 0), height - window[1])
    return (left, top, left + window[0], top + window[1])


# Versions -----------------------------------------------------------------------------------


class VersionFacts(Protocol):
    """What the rules read of a stored version."""

    @property
    def id(self) -> UUID: ...
    @property
    def number(self) -> int: ...
    @property
    def parent_version_id(self) -> UUID | None: ...
    @property
    def width(self) -> int | None: ...
    @property
    def height(self) -> int | None: ...
    @property
    def copy(self) -> dict[str, Any] | None: ...
    @property
    def overlays(self) -> tuple[Overlay, ...]: ...
    @property
    def crop(self) -> Crop | None: ...


def is_derivative(version: VersionFacts) -> bool:
    """Drawn by our code from another picture: it carries a crop or an overlay."""
    return bool(version.overlays) or version.crop is not None


def source_of[V: VersionFacts](version: V, versions: Mapping[UUID, V]) -> V:
    """The picture a crop or an overlay is drawn from: ``version`` itself when it is clean,
    otherwise the first clean ancestor. Every derivative is stored with its source as parent,
    so this is one step; the loop only guards against a chain."""
    found, seen = version, {version.id}
    while is_derivative(found) and found.parent_version_id is not None:
        parent = versions.get(found.parent_version_id)
        if parent is None or parent.id in seen:
            break
        found = parent
        seen.add(parent.id)
    return found


def will_drop(version: VersionFacts) -> tuple[str, ...]:
    """What a paid new picture will not carry over from the version it replaces. The member
    must be told before paying (UI-CONTRACT) and can add it again for free."""
    return (("overlay",) if version.overlays else ()) + (("crop",) if version.crop else ())


def changed(difference: float) -> bool:
    """Whether an edited picture differs visibly from the one that was edited."""
    return difference >= MIN_CHANGE


# Text ---------------------------------------------------------------------------------------


def _tidy(text: str) -> str:
    return unicodedata.normalize("NFC", " ".join(text.split()))


def _unsafe(text: str) -> bool:
    return LINK.search(text) is not None or any(is_hidden(char) for char in text)


def _member_words(text: Any, longest: int) -> str | None:
    """What a member wrote for a model, as it will be stored and sent, or None when it cannot
    be used. It goes to the model in a data section, never as part of the task."""
    cleaned = _tidy(text) if isinstance(text, str) else ""
    usable = MIN_INSTRUCTION <= len(cleaned) <= longest and not _unsafe(cleaned)
    return cleaned if usable else None


def check_instruction(text: Any) -> str:
    """A member's instruction for the image model."""
    cleaned = _member_words(text, MAX_INSTRUCTION)
    if cleaned is None:
        raise GenerationRefused("invalid_instruction")
    return cleaned


def clean_suggestion(text: Any) -> str:
    """A reviewer's suggestion on its way back to a model: a model wrote it, so it is cut to
    size rather than refused for its length, and refused only when nothing usable is left."""
    cleaned = _tidy(text)[:MAX_SUGGESTION].rstrip() if isinstance(text, str) else ""
    if len(cleaned) < MIN_INSTRUCTION or _unsafe(cleaned):
        raise GenerationRefused("invalid_instruction")
    return cleaned


EDITABLE_TEXT = ("primary_text", "headline", "description")


def check_edit(current: Copy, fields: Mapping[str, Any], objective: Objective) -> Copy:
    """The text after a member's manual edit (FR-062). A field left out keeps its value; the
    language and the tone are not editable. A member's words are never repaired silently: any
    rule the result breaks is returned as a finding and nothing is stored."""
    changes: dict[str, Any] = {
        name: unicodedata.normalize("NFC", str(value).strip())
        for name in EDITABLE_TEXT if (value := fields.get(name)) is not None}
    if fields.get("hashtags") is not None:
        changes["hashtags"] = tuple(str(tag).strip() for tag in fields["hashtags"])
    if fields.get("cta") is not None:
        changes["cta"] = str(fields["cta"])
    edited = replace(current, **changes)
    if edited == current:
        raise GenerationRefused("nothing_to_change")
    findings = check_copy(edited, objective)
    if findings:
        raise GenerationRefused("invalid_edit", findings=tuple(findings))
    return edited


# Requests -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class ItemFacts:
    """An item as read under the campaign, set and item locks."""

    set_status: SetStatus
    item: Item
    shown_number: int | None
    # Another action on this item has not finished.
    running: bool
    versions: int


def check_item(facts: ItemFacts, expected_version: int) -> None:
    """Whether any action may start on the item now. ``expected_version`` is the version the
    member was looking at."""
    if facts.set_status is SetStatus.RUNNING:
        raise GenerationRefused("generation_in_progress")
    if facts.set_status is SetStatus.STALE:
        raise GenerationRefused("set_stale")
    if facts.set_status is SetStatus.FAILED:
        raise GenerationRefused("set_not_delivered")
    if facts.item.status is not ItemStatus.READY or facts.shown_number is None:
        raise GenerationRefused("item_not_ready")
    if facts.shown_number != expected_version:
        raise GenerationRefused("stale_version")
    if facts.running:
        raise GenerationRefused("item_in_progress")
    if facts.versions >= MAX_VERSIONS:
        raise GenerationRefused("too_many_versions")


@dataclass(frozen=True)
class Context[V: VersionFacts]:
    """What a request is planned against."""

    kind: ItemKind
    shown: V
    # Every version of the item, by ID.
    versions: Mapping[UUID, V]
    objective: Objective


@dataclass(frozen=True)
class Planned:
    action: Action
    work: Work
    # Stored on the operation row: everything the worker needs besides the shown version.
    params: dict[str, Any]
    # What of the shown version the result will not carry.
    dropped: tuple[str, ...]

    @property
    def spec(self) -> WorkSpec:
        return WORKS[self.work]

    @property
    def origin(self) -> str:
        return ORIGINS[self.action]


Args = Mapping[str, Any]


def _regenerate(args: Args, context: Context[Any]) -> dict[str, Any]:
    """A text may get another tone and the member's own words; a visual takes neither."""
    is_text = context.kind is ItemKind.COPY
    params: dict[str, Any] = {}
    if (tone := args.get("tone")) is not None:
        if not is_text or tone not in TONES:
            raise GenerationRefused("invalid_request", ("tone",))
        params["tone"] = tone
    if (guidance := args.get("guidance")) is not None:
        words = _member_words(guidance, MAX_GUIDANCE)
        if not is_text or words is None:
            raise GenerationRefused("invalid_request", ("guidance",))
        # Kept where a reviewer's suggestion is, so a rewrite reads both the same way.
        params["text"] = words
    return params


def _instruct(args: Args, context: Context[Any]) -> dict[str, Any]:
    return {"instruction": check_instruction(args.get("instruction"))}


def _recommendation(args: Args, context: Context[Any]) -> dict[str, Any]:
    return {"kind": str(args.get("kind")), "text": clean_suggestion(args.get("text")),
            "review_id": str(args["review_id"]) if args.get("review_id") else None}


def _crop(args: Args, context: Context[Any]) -> dict[str, Any]:
    source = source_of(context.shown, context.versions)
    width, height = source.width or 0, source.height or 0
    wanted = crop_of(args.get("aspect"), args.get("focus_x"), args.get("focus_y"))
    box = crop_box(width, height, wanted)
    if box == crop_box(width, height, context.shown.crop):
        raise GenerationRefused("nothing_to_change")
    # The whole picture is stored as "no crop", so a full-size request removes the crop.
    return {"crop": wanted.to_payload() if box is not None else None}


def _overlay(args: Args, context: Context[Any]) -> dict[str, Any]:
    if args.get("kind") == "none":  # takes every text off the picture
        if not context.shown.overlays:
            raise GenerationRefused("nothing_to_change")
        return {"overlay": None}
    try:
        overlay = build(str(args.get("kind")), percent=args.get("percent"),
                        text=args.get("text"), cta=CTAS[context.objective][0],
                        spot=args.get("spot"))
    except OverlayRefused as refusal:
        raise GenerationRefused("invalid_overlay", (refusal.field,)) from refusal
    if merge(context.shown.overlays, overlay) == tuple(context.shown.overlays):
        raise GenerationRefused("nothing_to_change")
    return {"overlay": overlay.to_payload()}


def _restore(args: Args, context: Context[Any]) -> dict[str, Any]:
    wanted = args.get("version_id")
    target = context.versions.get(wanted) if isinstance(wanted, UUID) else None
    if target is None:
        raise GenerationRefused("not_found")
    if target.id == context.shown.id:
        raise GenerationRefused("already_current")
    return {"version_id": str(target.id)}


def _edit(args: Args, context: Context[Any]) -> dict[str, Any]:
    current = Copy.from_document(context.shown.copy or {})
    return {"copy": check_edit(current, args, context.objective).to_document()}


_PLANNERS: dict[Action, Callable[[Args, Context[Any]], dict[str, Any]]] = {
    Action.REGENERATE: _regenerate,
    Action.INSTRUCT: _instruct,
    Action.RECOMMENDATION: _recommendation,
    Action.CROP: _crop,
    Action.OVERLAY: _overlay,
    Action.RESTORE: _restore,
    Action.EDIT: _edit,
}


def plan_action(action: Action, args: Args, context: Context[Any]) -> Planned:
    """What the worker will do for a request, or the refusal. The kind of item is checked
    first, so a wrong pairing is never answered with a complaint about its fields."""
    work = work_for(action, context.kind, args.get("kind"))
    params = _PLANNERS[action](args, context)
    dropped = will_drop(context.shown) if work in _CLEAN_PICTURE else ()
    return Planned(action, work, params, dropped)
