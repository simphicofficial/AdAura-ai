"""The studio worker (FR-049, FR-050, FR-062 to FR-065; D38, D43): what one action on one item
makes, what it charges, and what it leaves alone when the model, storage, the campaign or the
item gets in the way. The image work, the format rules and the fixture models run for real."""

import hashlib
import io
from dataclasses import replace
from typing import Any
from uuid import uuid4

import pytest
from generation_worker_state import State, run
from generation_worker_state import install as install_state
from PIL import Image
from studio_worker_state import Studio, install

from adaura.adapters import image_processing
from adaura.adapters.ai.copy import CopyRequest, CopyResult
from adaura.adapters.ai.image import (
    EDIT_REQUEST,
    VARIATION,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    draw_fixture,
)
from adaura.adapters.image_processing import ImageChecker, Processed, fit_to_feed
from adaura.adapters.storage import StorageUnavailable
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.campaigns.jobs import FailureClass, JobStatus
from adaura.domain.creative.format_rules import Copy
from adaura.domain.creative.generation import Item, ItemKind, ItemStatus, SetStatus
from adaura.domain.creative.overlays import Overlay, OverlayKind, Spot
from adaura.domain.creative.studio import Action, Crop, operation_key
from adaura.workers import studio as worker
from adaura.workers.studio_makers import EMPHASIS

pytestmark = pytest.mark.anyio
DISCOUNT = Overlay(OverlayKind.DISCOUNT, "30% OFF")
SHOP = Overlay(OverlayKind.CTA, "Shop now")
SQUARE = {"crop": Crop("1:1").to_payload()}
BUSY = ImageModelError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
USED_UP = ImageModelError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "daily")
REFUSED = ImageModelError(FailureClass.INVALID_INPUT, "model_refused", "no")
TWIN = draw_fixture(ImageRequest(ImagePurpose.VISUAL, "x", {}, (), 99))


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
async def studio(monkeypatch: pytest.MonkeyPatch) -> Studio:
    """A finished set: four visuals and three texts, every hold settled."""
    s = State()
    install_state(s, monkeypatch)
    assert await run(s) == "succeeded"
    made = Studio(s)
    install(made, monkeypatch)
    return made


def visual(studio: Studio, slot: int = 1) -> Item:
    return studio.s.item(ItemKind.VISUAL, slot)


def text(studio: Studio, slot: int = 1) -> Item:
    return studio.s.item(ItemKind.COPY, slot)


def overlay(value: Overlay = DISCOUNT) -> dict[str, Any]:
    return {"overlay": value.to_payload()}


def file_of(studio: Studio, version: Any) -> bytes:
    return studio.s.storage.files[studio.s.assets[version.asset_id]["clean_key"]]


def unchanged(studio: Studio, item: Item, before: Any, charged: int) -> None:
    """A failed action leaves the item, the money and the hold as they were."""
    s = studio.s
    assert s.shown(s.items[item.id]).id == before.id
    assert s.charged == charged and s.still_held == []
    assert studio.operation().status == "failed"
    assert studio.operation().result_version_id is None


# Free actions: drawn, copied or checked by our own code -----------------------------------


async def test_an_overlay_is_a_new_version_of_the_same_item(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before = s.shown(item)
    calls, charged, metered = len(s.image_model.calls), s.charged, len(s.usage)
    assert await studio.do(Action.OVERLAY, item, overlay()) == "succeeded"
    assert s.message == "The text on the picture was updated."
    version = s.shown(visual(studio))
    assert version.id != before.id and version.parent_version_id == before.id
    assert (version.origin, version.operation_key) == ("overlay", operation_key(s.job_id))
    assert version.overlays == (DISCOUNT,) and version.model is None and version.crop is None
    assert (version.width, version.height, version.aspect) == (1080, 1350, "4:5")
    assert version.asset_id == worker.item_asset_id(s.job_id, 0)
    assert Image.open(io.BytesIO(file_of(studio, version))).size == (1080, 1350)
    assert file_of(studio, version) != file_of(studio, before)
    assert s.checks[version.id] == ("passed", ())
    # Drawn by our own code: no model call, no charge, and the other items are untouched.
    assert len(s.image_model.calls) == calls and s.charged == charged and len(s.usage) == metered
    assert s.shown(visual(studio, 2)).origin == "repaired"
    done = studio.operation()
    assert (done.status, done.result_version_id, done.attempts) == ("done", version.id, 0)
    assert s.progress[-2:] == [("item_started", None), ("item_ready", "ready")]


async def test_a_second_overlay_is_added_and_a_replaced_one_does_not_stay(
        studio: Studio) -> None:
    s = studio.s
    base = s.shown(visual(studio))
    await studio.do(Action.OVERLAY, visual(studio), overlay())
    await studio.do(Action.OVERLAY, visual(studio), overlay(SHOP))
    both = s.shown(visual(studio))
    assert both.overlays == (DISCOUNT, SHOP)
    assert both.parent_version_id == base.id  # always drawn on the picture the model made

    await studio.do(Action.OVERLAY, visual(studio),
                    overlay(Overlay(OverlayKind.DISCOUNT, "50% OFF")))
    replaced = s.shown(visual(studio))
    assert [o.text for o in replaced.overlays] == ["50% OFF", "Shop now"]
    assert replaced.parent_version_id == base.id


async def test_a_message_replaces_the_badges_and_can_be_taken_off(studio: Studio) -> None:
    s, words = studio.s, Overlay(OverlayKind.MESSAGE, "The winter edit", Spot.TOP_LEFT)
    base = s.shown(visual(studio))
    await studio.do(Action.OVERLAY, visual(studio), overlay())
    await studio.do(Action.OVERLAY, visual(studio), overlay(words))
    assert s.shown(visual(studio)).overlays == (words,)
    assert await studio.do(Action.OVERLAY, visual(studio), {"overlay": None}) == "succeeded"
    clean = s.shown(visual(studio))
    assert clean.overlays == () and clean.parent_version_id == base.id


async def test_a_crop_is_drawn_from_the_source_and_keeps_the_overlays(studio: Studio) -> None:
    s = studio.s
    base = s.shown(visual(studio))
    await studio.do(Action.OVERLAY, visual(studio), overlay())
    assert await studio.do(Action.CROP, visual(studio), SQUARE) == "succeeded"
    cropped = s.shown(visual(studio))
    assert (cropped.origin, cropped.crop, cropped.overlays) == (
        "cropped", Crop("1:1"), (DISCOUNT,))
    assert (cropped.width, cropped.height, cropped.aspect) == (1080, 1080, "1:1")
    assert cropped.parent_version_id == base.id
    assert Image.open(io.BytesIO(file_of(studio, cropped))).size == (1080, 1080)

    # An overlay on the cropped picture keeps the crop, and the full picture can come back.
    await studio.do(Action.OVERLAY, visual(studio), overlay(SHOP))
    assert s.shown(visual(studio)).crop == Crop("1:1")
    assert await studio.do(Action.CROP, visual(studio), {"crop": None}) == "succeeded"
    whole = s.shown(visual(studio))
    assert whole.crop is None and whole.overlays == (DISCOUNT, SHOP)
    assert (whole.width, whole.height) == (1080, 1350) and whole.parent_version_id == base.id
    assert s.charged == 8 and len(s.image_model.calls) == 4  # the set's own, nothing more


async def test_text_that_cannot_fit_fails_and_changes_nothing(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged = s.shown(item), s.charged
    long = overlay(Overlay(OverlayKind.DISCOUNT, "W" * 40))
    assert await studio.do(Action.OVERLAY, item, long) == "failed"
    assert s.code == "overlay_too_long" and s.retries == []
    unchanged(studio, item, before, charged)
    assert studio.operation().failure_code == "overlay_too_long"
    assert s.progress[-1] == ("item_failed", "overlay_too_long")


async def test_urdu_is_refused_when_it_cannot_be_shaped(
        studio: Studio, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(image_processing, "shaping_available", lambda: False)
    item = visual(studio)
    before = studio.s.shown(item)
    urdu = overlay(Overlay(OverlayKind.LIMITED_OFFER, "محدود پیشکش"))
    assert await studio.do(Action.OVERLAY, item, urdu) == "failed"
    assert studio.s.code == "urdu_not_supported"
    unchanged(studio, item, before, studio.s.charged)


async def test_an_action_on_a_version_no_longer_shown_is_stale(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    late = studio.ask(Action.OVERLAY, item, overlay(SHOP))
    # Another action landed first: the item moved on before this job ran.
    assert await studio.do(Action.OVERLAY, item, overlay()) == "succeeded"
    s.job_id, s.job, s.code = late, None, None
    s.again(1)
    assert await studio.run(late) == "failed"
    assert s.code == "stale_version" and studio.operation(late).status == "failed"
    assert s.shown(visual(studio)).overlays == (DISCOUNT,)


@pytest.mark.parametrize("status", [SetStatus.RUNNING, SetStatus.STALE])
async def test_nothing_is_made_for_a_set_that_is_running_or_stale(
        studio: Studio, status: SetStatus) -> None:
    s, item = studio.s, visual(studio)
    assert s.set is not None
    before = s.shown(item)
    s.set = replace(s.set, status=status)
    assert await studio.do(Action.OVERLAY, item, overlay()) == "failed"
    assert s.code == "inputs_changed"
    unchanged(studio, item, before, s.charged)


async def test_nothing_is_made_for_an_item_without_a_version(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    studio.ask(Action.OVERLAY, item, overlay())
    s.items[item.id] = replace(item, status=ItemStatus.FAILED)
    assert await studio.run() == "failed" and s.code == "stale_version"


async def test_a_message_delivered_twice_draws_once(studio: Studio) -> None:
    s = studio.s
    assert await studio.do(Action.OVERLAY, visual(studio), overlay()) == "succeeded"
    shown, uploads = s.shown(visual(studio)), len(s.storage.files)
    assert await studio.run() == "duplicate"
    # The message came again after the operation ended: nothing more is made.
    s.job = None
    s.again(2)
    assert await studio.run() == "succeeded"
    assert s.shown(visual(studio)).id == shown.id and len(s.storage.files) == uploads


async def test_a_storage_outage_retries_a_free_action(studio: Studio) -> None:
    s = studio.s
    s.storage.fail["download"] = [StorageUnavailable("down")]
    assert await studio.do(Action.OVERLAY, visual(studio), overlay()) == "retrying"
    assert s.retries == ["storage_unavailable"] and studio.operation().running
    s.again(2)
    assert await studio.run() == "succeeded"
    assert s.shown(visual(studio)).overlays == (DISCOUNT,)


async def test_a_picture_removed_from_storage_cannot_be_drawn_on(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before = s.shown(item)
    del s.storage.files[s.assets[before.asset_id]["clean_key"]]
    assert await studio.do(Action.OVERLAY, item, overlay()) == "failed"
    assert s.code == "version_unavailable"
    unchanged(studio, item, before, s.charged)


async def test_a_job_without_its_operation_fails_as_gone(studio: Studio) -> None:
    s = studio.s
    s.job_id, s.job, s.code = uuid4(), None, None
    s.again(1)
    assert await studio.run() == "failed" and s.code == "gone"


async def test_a_read_only_business_gets_nothing_made(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before = s.shown(item)
    s.writable = False
    assert await studio.do(Action.OVERLAY, item, overlay()) == "failed"
    assert s.code == "read_only"
    unchanged(studio, item, before, s.charged)


async def test_a_manual_edit_is_stored_as_the_member_wrote_it(studio: Studio) -> None:
    s, item = studio.s, text(studio)
    before = s.shown(item)
    edited = replace(Copy.from_document(before.copy or {}), headline="Lawn, hand finished")
    calls = len(s.usage)
    assert await studio.do(Action.EDIT, item, {"copy": edited.to_document()}) == "succeeded"
    version = s.shown(text(studio))
    assert (version.origin, version.parent_version_id) == ("edited", before.id)
    assert Copy.from_document(version.copy or {}) == edited
    assert version.asset_id is None and version.model is None
    assert s.checks[version.id] == ("passed", ()) and len(s.usage) == calls
    assert s.message == "The text was updated."


async def test_a_manual_edit_that_breaks_the_rules_is_never_stored(studio: Studio) -> None:
    s, item = studio.s, text(studio)
    before = s.shown(item)
    broken = replace(Copy.from_document(before.copy or {}), headline="x" * 200)
    assert await studio.do(Action.EDIT, item, {"copy": broken.to_document()}) == "failed"
    assert s.code == "format_blocked"
    unchanged(studio, item, before, s.charged)


async def test_a_text_is_restored_as_a_new_version(studio: Studio) -> None:
    s, item = studio.s, text(studio)
    first = s.shown(item)
    edited = replace(Copy.from_document(first.copy or {}), headline="Lawn, hand finished")
    await studio.do(Action.EDIT, item, {"copy": edited.to_document()})
    assert await studio.do(Action.RESTORE, text(studio),
                           {"version_id": str(first.id)}) == "succeeded"
    restored = s.shown(text(studio))
    assert restored.origin == "restored" and restored.copy == first.copy
    assert restored.parent_version_id == first.id and restored.number == 3
    # Nothing was overwritten: all three versions are still there.
    assert sorted(v.number for v in s.versions.values() if v.item_id == item.id) == [1, 2, 3]


async def test_a_picture_is_restored_as_a_checked_copy_of_its_file(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    first = s.shown(item)
    await studio.do(Action.OVERLAY, item, overlay())
    with_overlay = s.shown(visual(studio))
    await studio.do(Action.CROP, visual(studio), SQUARE)
    calls = len(s.image_model.calls)

    assert await studio.do(Action.RESTORE, visual(studio),
                           {"version_id": str(with_overlay.id)}) == "succeeded"
    restored = s.shown(visual(studio))
    assert restored.origin == "restored" and restored.asset_id != with_overlay.asset_id
    assert file_of(studio, restored) == file_of(studio, with_overlay)
    assert (restored.overlays, restored.crop, restored.phash) == (
        (DISCOUNT,), None, with_overlay.phash)
    # It still points at the clean picture, so the next overlay does not stack on this one.
    assert restored.parent_version_id == first.id
    await studio.do(Action.OVERLAY, visual(studio), overlay(SHOP))
    assert s.shown(visual(studio)).overlays == (DISCOUNT, SHOP)
    assert s.shown(visual(studio)).parent_version_id == first.id

    # A clean picture restored is its own source.
    assert await studio.do(Action.RESTORE, visual(studio),
                           {"version_id": str(first.id)}) == "succeeded"
    clean = s.shown(visual(studio))
    assert clean.parent_version_id == first.id and clean.overlays == ()
    assert len(s.image_model.calls) == calls


async def test_a_picture_whose_file_changed_is_not_restored(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    first = s.shown(item)
    await studio.do(Action.OVERLAY, item, overlay())
    shown = s.shown(visual(studio))
    key = s.assets[first.asset_id]["clean_key"]
    s.storage.files[key] = s.storage.files[key] + b"tampered"
    assert await studio.do(Action.RESTORE, visual(studio),
                           {"version_id": str(first.id)}) == "failed"
    assert s.code == "version_unavailable"
    unchanged(studio, visual(studio), shown, s.charged)


async def test_a_version_of_another_item_is_not_restored(studio: Studio) -> None:
    s = studio.s
    other = s.shown(visual(studio, 2))
    assert await studio.do(Action.RESTORE, visual(studio),
                           {"version_id": str(other.id)}) == "failed"
    assert s.code == "version_unavailable"


# Paid actions: a model makes the result -----------------------------------------------------


async def test_a_regenerated_visual_is_new_distinct_and_charged_once(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, others = s.shown(item), [s.shown(visual(studio, slot)).id for slot in (2, 3, 4)]
    job = studio.ask(Action.REGENERATE, item)
    assert await studio.run() == "succeeded" and s.message == "The new visual is ready."
    version = s.shown(visual(studio))
    assert (version.origin, version.parent_version_id) == ("regenerated", before.id)
    assert version.phash != before.phash and version.asset_id == worker.item_asset_id(job, 1)
    assert s.assets[version.asset_id]["output_slot"] == 1
    assert s.charges[operation_key(job)] == 2 and s.charged == 10 and s.still_held == []
    assert [s.shown(visual(studio, slot)).id for slot in (2, 3, 4)] == others
    # One call, asked as a different take, metered under the action's own key.
    assert s.image_model.calls[4:] == [(1, 1)]
    assert VARIATION in s.image_model.requests[(1, 1)].detail
    row = s.usage[-1]
    assert (row.capability, row.operation_key, row.attempt) == ("image", operation_key(job), 1)
    assert studio.operation().attempts == 1 and studio.operation().status == "done"


async def test_a_paid_new_picture_drops_the_overlay_and_the_crop(studio: Studio) -> None:
    s = studio.s
    await studio.do(Action.OVERLAY, visual(studio), overlay())
    await studio.do(Action.CROP, visual(studio), SQUARE)
    shown = s.shown(visual(studio))
    assert await studio.do(Action.REGENERATE, visual(studio)) == "succeeded"
    fresh = s.shown(visual(studio))
    assert fresh.overlays == () and fresh.crop is None and fresh.aspect == "4:5"
    assert fresh.parent_version_id == shown.id


async def test_a_near_copy_uses_one_call_and_the_second_is_kept(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    s.image_model.plan[(1, 1)] = file_of(studio, s.shown(visual(studio, 2)))
    job = studio.ask(Action.REGENERATE, item)
    assert await studio.run() == "succeeded"
    assert s.image_model.calls[4:] == [(1, 1), (1, 2)]
    assert s.charges[operation_key(job)] == 2 and studio.operation().attempts == 2
    assert s.shown(visual(studio)).asset_id == worker.item_asset_id(job, 2)


async def test_two_near_copies_fail_and_charge_nothing(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged = s.shown(item), s.charged
    for attempt in (1, 2):
        s.image_model.plan[(1, attempt)] = file_of(studio, before)
    files = len(s.storage.files)
    assert await studio.do(Action.REGENERATE, item) == "failed"
    assert s.code == "not_distinct" and studio.operation().attempts == 2
    unchanged(studio, item, before, charged)
    assert len(s.storage.files) == files  # a picture that is not kept is never stored


async def test_a_model_that_refuses_twice_fails_the_action(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged = s.shown(item), s.charged
    for attempt in (1, 2):
        s.image_model.plan[(1, attempt)] = REFUSED
    assert await studio.do(Action.REGENERATE, item) == "failed"
    assert s.code == "model_refused" and s.job is JobStatus.FAILED
    unchanged(studio, item, before, charged)


async def test_a_rate_limit_gives_the_call_back_and_the_job_retries(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    s.image_model.plan[(1, 1)] = BUSY
    job = studio.ask(Action.REGENERATE, item)
    assert await studio.run() == "retrying" and s.retries == ["model_rate_limited"]
    assert studio.operation().attempts == 0 and studio.operation().running
    assert s.still_held == [operation_key(job)]
    del s.image_model.plan[(1, 1)]
    s.again(2)
    assert await studio.run() == "succeeded"
    assert s.charges[operation_key(job)] == 2 and studio.operation().attempts == 1


async def test_a_used_up_daily_limit_ends_the_action_and_releases_the_hold(
        studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged = s.shown(item), s.charged
    s.image_model.plan[(1, 1)] = USED_UP
    assert await studio.do(Action.REGENERATE, item) == "failed"
    assert s.code == "model_quota_exhausted" and s.retries == []
    unchanged(studio, item, before, charged)


async def test_an_outage_on_the_last_attempt_fails_and_releases_the_hold(
        studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged = s.shown(item), s.charged
    s.image_model.plan[(1, 1)] = BUSY
    studio.ask(Action.REGENERATE, item)
    s.again(3)
    assert await studio.run() == "failed" and s.code == "model_rate_limited"
    unchanged(studio, item, before, charged)


async def test_a_call_that_hangs_is_cut_off_and_retried(studio: Studio) -> None:
    s = studio.s
    s.image_model.delay = 0.2
    studio.ask(Action.REGENERATE, visual(studio))
    assert await studio.run(call_timeout=0.02) == "retrying"
    assert s.retries == ["model_unavailable"] and studio.operation().attempts == 0


async def test_an_attempt_over_its_time_limit_is_retried(studio: Studio) -> None:
    s = studio.s
    s.image_model.delay = 0.2
    studio.ask(Action.REGENERATE, visual(studio))
    assert await studio.run(attempt_timeout=0.05) == "retrying"
    assert s.retries == ["timed_out"] and studio.operation().attempts == 0


async def test_an_instruction_edits_the_clean_picture_with_the_edit_model(
        studio: Studio) -> None:
    s = studio.s
    base = s.shown(visual(studio))
    await studio.do(Action.OVERLAY, visual(studio), overlay())
    shown = s.shown(visual(studio))
    job = studio.ask(Action.INSTRUCT, visual(studio), {"instruction": "Darker background"})
    assert await studio.run() == "succeeded" and s.message == "The edited visual is ready."
    request = studio.edit_model.requests[(1, 1)]
    assert request.purpose is ImagePurpose.EDIT and request.aspect_ratio == "4:5"
    assert request.data == {EDIT_REQUEST: "Darker background"} and request.detail == ""
    # The model is given the picture without the overlay, at full Feed size, and nothing
    # else: an edit has to keep the garment's detail.
    assert len(request.images) == 1 and len(s.image_model.calls) == 4
    assert Image.open(io.BytesIO(request.images[0].data)).size == (1080, 1350)
    edited = s.shown(visual(studio))
    assert (edited.origin, edited.parent_version_id) == ("instructed", shown.id)
    assert edited.overlays == () and edited.phash != base.phash
    assert s.charges[operation_key(job)] == 2 and s.usage[-1].capability == "edit"


async def test_an_edit_that_changes_nothing_is_asked_again_then_fails(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged = s.shown(item), s.charged
    for attempt in (1, 2):
        studio.edit_model.plan[(1, attempt)] = file_of(studio, before)
    assert await studio.do(Action.INSTRUCT, item, {"instruction": "Add a shadow"}) == "failed"
    assert s.code == "not_changed" and studio.edit_model.calls == [(1, 1), (1, 2)]
    assert studio.edit_model.requests[(1, 2)].detail == EMPHASIS
    unchanged(studio, item, before, charged)


async def test_an_edit_that_drifts_into_another_item_is_turned_away(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    other = file_of(studio, s.shown(visual(studio, 3)))
    for attempt in (1, 2):
        studio.edit_model.plan[(1, attempt)] = other
    assert await studio.do(Action.INSTRUCT, item, {"instruction": "New pose"}) == "failed"
    assert s.code == "not_distinct"


async def test_a_rewritten_text_differs_from_every_variant_and_costs_one(
        studio: Studio) -> None:
    s, item = studio.s, text(studio)
    before = s.shown(item)
    taken = {Copy.from_document(s.shown(i).copy or {}).text for i in s.texts()}
    job = studio.ask(Action.REGENERATE, item, {"tone": "bold"})
    assert await studio.run() == "succeeded" and s.message == "The new text is ready."
    version = s.shown(text(studio))
    written = Copy.from_document(version.copy or {})
    assert written.text not in taken and written.tone == "bold"
    assert (version.origin, version.parent_version_id) == ("regenerated", before.id)
    assert version.prompt_version == "copy.revise.v3" and version.asset_id is None
    assert s.charges[operation_key(job)] == 1
    row = s.usage[-1]
    assert (row.capability, row.operation_key) == ("copy", operation_key(job))


class Echo:
    """A copy writer that always answers with the same document."""

    provider, model = "fixture", "fixture-copy-v1"

    def __init__(self, document: dict[str, Any]) -> None:
        self.document = document
        self.requests: list[CopyRequest] = []

    async def write(self, request: CopyRequest) -> CopyResult:
        self.requests.append(request)
        return CopyResult((dict(self.document),), self.model, request.prompt_version)


async def test_a_rewrite_that_repeats_a_variant_is_corrected_once_then_fails(
        studio: Studio) -> None:
    s, item = studio.s, text(studio)
    before, charged = s.shown(item), s.charged
    echo = Echo(dict(s.shown(text(studio, 2)).copy or {}))
    s.copy_writer = echo
    assert await studio.do(Action.REGENERATE, item) == "failed"
    assert s.code == "copy_invalid" and len(echo.requests) == 2
    assert echo.requests[0].feedback is None
    assert "two variants said the same thing" in (echo.requests[1].feedback or "")
    unchanged(studio, item, before, charged)


async def test_an_accepted_recommendation_does_the_work_its_kind_names(
        studio: Studio) -> None:
    s = studio.s
    echo = Echo(replace(Copy.from_document(s.shown(text(studio)).copy or {}),
                        headline="Made for the heat", primary_text="A new line entirely.",
                        ).to_document())
    s.copy_writer = echo
    advice = {"kind": "rewrite", "text": "Lead with the fabric.", "review_id": str(uuid4())}
    assert await studio.do(Action.RECOMMENDATION, text(studio), advice) == "succeeded"
    assert s.shown(text(studio)).origin == "recommendation"
    assert echo.requests[0].guidance == "Lead with the fabric."

    advice = {"kind": "instruct", "text": "Lighten the wall.", "review_id": str(uuid4())}
    assert await studio.do(Action.RECOMMENDATION, visual(studio), advice) == "succeeded"
    assert s.shown(visual(studio)).origin == "recommendation"
    assert studio.edit_model.requests[(1, 1)].data == {EDIT_REQUEST: "Lighten the wall."}

    advice = {"kind": "regenerate", "text": "Show the garment.", "review_id": str(uuid4())}
    assert await studio.do(Action.RECOMMENDATION, visual(studio, 2), advice) == "succeeded"
    assert s.shown(visual(studio, 2)).origin == "recommendation"
    assert s.image_model.calls[-1] == (2, 1)


# Money ------------------------------------------------------------------------------------


async def test_a_rate_of_zero_runs_free(studio: Studio) -> None:
    s, charged = studio.s, studio.s.charged
    studio.ask(Action.REGENERATE, visual(studio), held=False)
    assert await studio.run() == "succeeded"
    assert s.charged == charged and s.shown(visual(studio)).origin == "regenerated"


async def test_a_released_hold_pays_for_nothing(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before = s.shown(item)
    job = studio.ask(Action.REGENERATE, item)
    s.holds[operation_key(job)] = replace(s.holds[operation_key(job)], status="released")
    assert await studio.run() == "failed" and s.code == "attempts_exhausted"
    assert len(s.image_model.calls) == 4 and s.shown(visual(studio)).id == before.id


async def test_a_daily_cap_stops_the_action_before_any_call(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged = s.shown(item), s.charged
    s.spend = Spend(10**12, 10**12, 10**6)
    assert await studio.do(Action.REGENERATE, item) == "failed"
    assert s.code in ("ai_budget_reached", "ai_paused") and len(s.image_model.calls) == 4
    unchanged(studio, item, before, charged)


async def test_a_worker_killed_after_storing_is_not_charged_twice(studio: Studio) -> None:
    s = studio.s
    job = studio.ask(Action.REGENERATE, visual(studio))
    assert await studio.run() == "succeeded"
    shown, charged, calls = s.shown(visual(studio)), s.charged, len(s.image_model.calls)
    # The message is delivered again as if the first delivery had never been acknowledged.
    s.job = None
    s.again(2)
    assert await studio.run(job) == "succeeded"
    assert s.shown(visual(studio)).id == shown.id and s.charged == charged
    assert len(s.image_model.calls) == calls


async def test_inputs_that_change_during_the_call_discard_the_result(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    before, charged, files = s.shown(item), s.charged, len(s.storage.files)

    def edit_campaign(call: int) -> None:
        s.campaign = replace(s.campaign, brand_version=2)

    s.after_call = edit_campaign
    assert await studio.do(Action.REGENERATE, item) == "failed"
    assert s.code == "inputs_changed"
    unchanged(studio, item, before, charged)
    assert len(s.storage.files) == files and len(s.storage.deleted) == 2


async def test_an_item_that_moved_on_during_the_call_keeps_what_it_shows(
        studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    other = s.shown(visual(studio, 2))

    def move_on(call: int) -> None:
        s.items[item.id] = replace(s.items[item.id], current_version_id=other.id)

    s.after_call = move_on
    assert await studio.do(Action.REGENERATE, item) == "failed"
    assert s.code == "stale_version" and s.still_held == []
    assert s.items[item.id].current_version_id == other.id


async def test_a_look_alike_stored_during_the_call_turns_the_result_away(
        studio: Studio) -> None:
    """Two pictures that look alike finish together: the check under the lock sees the
    first, and the second call makes a different one."""
    s, item = studio.s, visual(studio)
    checked = await ImageChecker(1).check(TWIN)
    assert isinstance(checked, Processed)
    fitted = fit_to_feed(checked, None)
    assert fitted is not None
    s.image_model.plan[(1, 1)] = TWIN
    job = studio.ask(Action.REGENERATE, item)

    def another_lands(call: int) -> None:
        if call == 5:  # the first call of this job, after the set's four
            twin = s.shown(visual(studio, 2))
            s.versions[twin.id] = replace(twin, phash=fitted.phash)

    s.after_call = another_lands
    assert await studio.run() == "succeeded"
    assert s.image_model.calls[4:] == [(1, 1), (1, 2)]
    assert s.shown(visual(studio)).asset_id == worker.item_asset_id(job, 2)
    assert s.charges[operation_key(job)] == 2 and len(s.storage.deleted) == 2


async def test_the_result_is_stored_with_the_locks_taken_in_order(studio: Studio) -> None:
    s = studio.s
    s.locks.clear()
    assert await studio.do(Action.REGENERATE, visual(studio)) == "succeeded"
    assert s.locks == ["campaign", "set", "item"]


async def test_a_restored_file_keeps_its_recorded_hash(studio: Studio) -> None:
    s, item = studio.s, visual(studio)
    first = s.shown(item)
    await studio.do(Action.OVERLAY, item, overlay())
    await studio.do(Action.RESTORE, visual(studio), {"version_id": str(first.id)})
    restored = s.shown(visual(studio))
    digest = hashlib.sha256(file_of(studio, restored)).hexdigest()
    assert s.assets[restored.asset_id]["sha256"] == digest == s.assets[first.asset_id]["sha256"]
