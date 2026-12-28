"""The set worker (D34, D36, D40): what is delivered, what is charged, and what a slot, a text
or a whole set does when the model, storage or the campaign gets in the way. The graph, the
image work, the format rules and the fixture models run for real."""

import io
from dataclasses import replace
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
from generation_worker_state import (
    BUSINESS,
    PRODUCT,
    PRODUCT_KEY,
    State,
    encode,
    generation,
    install,
    product_photo,
    run,
)
from langgraph.checkpoint.memory import InMemorySaver
from PIL import Image

from adaura.adapters.ai.copy import CopyWriterError, FixtureCopyWriter, UnavailableCopyWriter
from adaura.adapters.ai.image import (
    VARIATION,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    draw_fixture,
    visual_detail,
)
from adaura.adapters.credits import Reservation
from adaura.adapters.image_processing import perceptual_hash
from adaura.adapters.storage import StorageUnavailable
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.campaigns.jobs import FailureClass, JobStatus
from adaura.domain.creative.format_rules import Copy, check_copy
from adaura.domain.creative.generation import (
    STAGE_GENERATING,
    STAGE_INPUT,
    STAGE_REVIEW,
    ItemKind,
    ItemStatus,
    SetStatus,
    copy_credit_key,
    copy_key,
    failure_message,
    hamming,
    visual_key,
)
from adaura.workers import generation as worker

pytestmark = pytest.mark.anyio
BUSY = ImageModelError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
USED_UP = ImageModelError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "daily")
REFUSED = ImageModelError(FailureClass.INVALID_INPUT, "model_refused", "no",
                          input_tokens=40, output_tokens=2)
GONE = ImageModelError(FailureClass.INVALID_INPUT, "model_gone", "gone")
SAME = draw_fixture(ImageRequest(ImagePurpose.VISUAL, "x", {}, (), 99))


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def state(monkeypatch: pytest.MonkeyPatch) -> State:
    s = State()
    install(s, monkeypatch)
    return s


# A set ------------------------------------------------------------------------------------


async def test_a_set_delivers_every_visual_and_three_texts(state: State) -> None:
    assert await run(state) == "succeeded"
    assert state.set is not None and state.set.status is SetStatus.COMPLETE
    assert state.statuses() == ["ready"] * 4 and state.statuses(ItemKind.COPY) == ["ready"] * 3
    assert state.campaign.stage == STAGE_REVIEW and state.job is JobStatus.SUCCEEDED
    assert state.message == "4 of 4 visuals and 3 text variants are ready."
    # Each delivered visual is charged at its rate, once; nothing is left held.
    assert state.charges == {visual_key(state.job_id, slot): 2 for slot in (1, 2, 3, 4)}
    assert state.still_held == []
    assert sorted(state.image_model.calls) == [(1, 1), (2, 1), (3, 1), (4, 1)]
    assert list(state.run_status.values()) == ["completed"]


async def test_each_visual_is_a_feed_size_picture_with_its_check(state: State) -> None:
    await run(state)
    hashes = []
    for item in state.visuals():
        version = state.shown(item)
        assert version.operation_key == visual_key(state.job_id, item.slot)
        # The fixture draws 1024 by 1280; the one repair pass brings it to 1080 by 1350.
        assert (version.origin, version.width, version.height, version.aspect) == (
            "repaired", 1080, 1350, "4:5")
        outcome, findings = state.checks[version.id]
        assert outcome == "repaired" and [f.code for f in findings] == ["dimensions"]
        assert version.asset_id == worker.visual_asset_id(state.job_id, item.slot, 1)
        facts = state.assets[version.asset_id]
        assert facts["output_slot"] == item.slot * 10 + 1
        assert "/g/" in facts["clean_key"] and facts["clean_key"] in state.storage.files
        stored = state.storage.files[facts["clean_key"]]
        assert Image.open(io.BytesIO(stored)).size == (1080, 1350)
        assert version.phash == perceptual_hash(stored)
        hashes.append(version.phash)
    assert all(hamming(a, b) >= 10 for i, a in enumerate(hashes) for b in hashes[i + 1:])


async def test_each_text_fits_the_feed_in_the_requested_tone(state: State) -> None:
    await run(state)
    tones = []
    for item in state.texts():
        version = state.shown(item)
        assert version.operation_key == copy_key(state.job_id, item.slot)
        assert version.asset_id is None and version.copy is not None
        copy = Copy.from_document(version.copy)
        assert check_copy(copy, Objective.SALES) == [] and copy.language == "english"
        assert state.checks[version.id][0] in ("passed", "repaired")
        tones.append(copy.tone)
    assert tones == ["warm", "bold", "warm"]
    [request] = state.copy_writer.calls
    assert (request.tones, request.variants, request.feedback) == (("warm", "bold"), 3, None)
    assert request.brand["brand_voice"] == "Calm" and request.references == ()


async def test_the_model_gets_a_reduced_product_picture_and_text_only_as_data(
        state: State) -> None:
    await run(state)
    studio, lifestyle = state.image_model.requests[(1, 1)], state.image_model.requests[(2, 1)]
    [picture] = studio.images
    assert (picture.label, picture.content_type) == ("main", "image/jpeg")
    assert max(Image.open(io.BytesIO(picture.data)).size) <= 2048
    assert studio.detail == visual_detail("studio", on_model=False)
    assert VARIATION not in studio.detail
    assert lifestyle.detail == visual_detail("lifestyle", on_model=False, own_scene=True)
    assert studio.data["product_name"] == "Lawn suit"
    assert studio.data["brand_colour"] == "#B5179E"
    assert "scene" not in studio.data  # the member's scene is for lifestyle visuals
    assert lifestyle.data["scene"] == "A rooftop at dusk"
    assert "occasion" not in lifestyle.data
    # An image model draws words it reads, and the preferred style chose the treatments already.
    assert not {"key_message", "brand_style"} & set(studio.data)
    assert state.storage.files[PRODUCT_KEY] == product_photo()  # the upload is never changed


async def test_a_picture_is_told_the_place_and_the_occasion(state: State) -> None:
    """Without them a real model put Christmas trees in an advertisement for Eid in Lahore."""
    state.brand["primary_market"], state.occasion = "Lahore", SimpleNamespace(name="Eid-ul-Fitr")
    await run(state)
    for slot in (1, 2, 3):
        data = state.image_model.requests[(slot, 1)].data
        assert (data["place"], data["occasion"]) == ("Lahore", "Eid-ul-Fitr")
    assert "crescent moon" in state.image_model.requests[(3, 1)].detail


async def test_every_model_call_writes_one_usage_row_and_progress_is_reported(
        state: State) -> None:
    await run(state)
    images = [u for u in state.usage if u.capability == "image"]
    assert sorted(u.operation_key for u in images) == [
        visual_key(state.job_id, slot) for slot in (1, 2, 3, 4)]
    assert all((u.outcome, u.image_count, u.input_tokens, u.attempt) == ("ok", 1, 100, 1)
               for u in images)
    [text] = [u for u in state.usage if u.capability == "copy"]
    assert text.operation_key == copy_credit_key(state.job_id) and text.outcome == "ok"
    kinds = [kind for kind, _ in state.progress]
    assert kinds.count("slot_started") == kinds.count("slot_ready") == 4
    assert kinds.count("copy_ready") == 1 and kinds[-1] == "set_done"
    assert len(state.progress) <= 12  # a set stays a small stream


@pytest.mark.parametrize("target", [3, 5])
async def test_three_and_five_visuals(target: int, monkeypatch: pytest.MonkeyPatch) -> None:
    state = State(target)
    install(state, monkeypatch)
    assert await run(state) == "succeeded"
    assert state.set is not None and state.set.status is SetStatus.COMPLETE
    assert state.statuses() == ["ready"] * target and state.charged == 2 * target
    assert state.message == f"{target} of {target} visuals and 3 text variants are ready."


async def test_the_campaign_is_locked_before_the_set_when_closing(state: State) -> None:
    await run(state)
    closing = state.locks[state.locks.index("campaign"):]
    assert closing[:2] == ["campaign", "set"]


# Slots ------------------------------------------------------------------------------------


async def test_a_refusal_uses_one_attempt_and_the_second_delivers(state: State) -> None:
    state.image_model.plan[(2, 1)] = REFUSED
    assert await run(state) == "succeeded"
    assert state.statuses() == ["ready"] * 4 and state.charged == 8
    assert state.item(ItemKind.VISUAL, 2).attempts == 2
    first, retry = state.image_model.requests[(2, 1)], state.image_model.requests[(2, 2)]
    assert retry.detail.endswith(VARIATION) and retry.seed != first.seed
    version = state.shown(state.item(ItemKind.VISUAL, 2))
    assert version.asset_id == worker.visual_asset_id(state.job_id, 2, 2)
    assert state.assets[version.asset_id]["output_slot"] == 22
    refused = [u for u in state.usage if u.outcome == "refused"]
    assert len(refused) == 1 and refused[0].input_tokens == 40
    assert len([u for u in state.usage if u.capability == "image"]) == 5


@pytest.mark.parametrize(("answer", "code", "status"), [
    (REFUSED, "model_refused", "failed"),
    (0, "model_refused", "failed"),
    (b"not an image", "model_output_invalid", "failed"),
    ("wide", "format_blocked", "blocked"),
])
async def test_a_slot_that_fails_twice_ends_with_its_reason_and_is_not_charged(
        state: State, answer: Any, code: str, status: str) -> None:
    if answer == "wide":
        answer = encode(Image.new("RGB", (1920, 1080), "teal"))
    state.image_model.plan[(3, 1)] = state.image_model.plan[(3, 2)] = answer
    assert await run(state) == "succeeded"
    slot = state.item(ItemKind.VISUAL, 3)
    assert (slot.status.value, slot.failure_code, slot.attempts) == (status, code, 2)
    assert slot.current_version_id is None
    assert state.statuses() == ["ready", "ready", status, "ready"]
    assert state.set is not None and state.set.status is SetStatus.COMPLETE  # 3 of 4
    assert state.charges[visual_key(state.job_id, 3)] == 0 and state.charged == 6
    assert state.message == "3 of 4 visuals and 3 text variants are ready."
    assert ("slot_failed", code) in state.progress
    assert state.image_model.calls.count((3, 1)) == state.image_model.calls.count((3, 2)) == 1


async def test_a_model_that_is_gone_ends_the_slot_at_once(state: State) -> None:
    state.image_model.plan[(1, 1)] = GONE
    await run(state)
    slot = state.item(ItemKind.VISUAL, 1)
    assert (slot.status, slot.failure_code, slot.attempts) == (
        ItemStatus.FAILED, "model_gone", 1)
    assert (1, 2) not in state.image_model.calls


async def test_the_first_usable_image_fills_the_slot_and_the_rest_are_dropped(
        state: State) -> None:
    request = ImageRequest(ImagePurpose.VISUAL, "x", {}, (), 7)
    state.image_model.plan[(1, 1)] = [b"not an image", draw_fixture(request),
                                      draw_fixture(request, 1)]
    await run(state)
    assert state.statuses() == ["ready"] * 4
    [row] = [u for u in state.usage if u.operation_key == visual_key(state.job_id, 1)]
    assert (row.image_count, row.outcome) == (3, "ok")
    assert len(state.assets) == 4  # one stored picture per slot, never the extras


async def test_a_copy_of_a_sibling_is_refused_and_retried(state: State) -> None:
    for slot in (1, 2, 3, 4):
        state.image_model.plan[(slot, 1)] = SAME
    assert await run(state, slot_concurrency=1) == "succeeded"
    # One slot keeps the picture; the other three each needed their second attempt.
    assert state.statuses() == ["ready"] * 4
    assert sorted(i.attempts for i in state.visuals()) == [1, 2, 2, 2]
    assert len({state.shown(i).phash for i in state.visuals()}) == 4
    assert len(state.assets) == 4


async def test_two_slots_finishing_together_never_both_keep_the_same_picture(
        state: State) -> None:
    for slot in (1, 2):
        state.image_model.plan[(slot, 1)] = state.image_model.plan[(slot, 2)] = SAME
    state.image_model.delay = 0.01  # both calls are in flight before either stores
    await run(state, slot_concurrency=4)
    pair = [state.item(ItemKind.VISUAL, slot) for slot in (1, 2)]
    assert sorted(i.status.value for i in pair) == ["failed", "ready"]
    loser = next(i for i in pair if i.status is ItemStatus.FAILED)
    assert loser.failure_code == "not_distinct"
    assert state.charges[visual_key(state.job_id, loser.slot)] == 0
    # Only delivered pictures stay in storage.
    stored = [k for k in state.storage.files if "/g/" in k and "clean" in k]
    assert len(stored) == len(state.assets) == 3


async def test_the_product_photo_itself_is_never_delivered(state: State) -> None:
    back = encode(Image.open(io.BytesIO(product_photo())).resize((1024, 1280)))
    state.image_model.plan[(1, 1)] = state.image_model.plan[(1, 2)] = back
    await run(state)
    slot = state.item(ItemKind.VISUAL, 1)
    assert (slot.status, slot.failure_code) == (ItemStatus.FAILED, "not_distinct")


async def test_no_visual_at_all_fails_the_set_and_charges_nothing(state: State) -> None:
    for slot in (1, 2, 3, 4):
        state.image_model.plan[(slot, 1)] = state.image_model.plan[(slot, 2)] = REFUSED
    assert await run(state) == "failed"
    assert state.set is not None
    assert (state.set.status, state.set.failure_code) == (SetStatus.FAILED, "model_refused")
    assert (state.job, state.code) == (JobStatus.FAILED, "model_refused")
    assert state.message == "The image model declined this request."
    assert state.charged == 0 and state.still_held == []
    assert state.campaign.stage == STAGE_INPUT
    assert state.statuses(ItemKind.COPY) == ["ready"] * 3  # delivered text is kept, free
    assert list(state.run_status.values()) == ["failed"]


async def test_a_released_hold_pays_for_nothing(state: State) -> None:
    state.hold(state.job_id, [2], status="settled")
    await run(state)
    slot = state.item(ItemKind.VISUAL, 2)
    assert (slot.status, slot.failure_code, slot.attempts) == (
        ItemStatus.FAILED, "attempts_exhausted", 0)
    assert (2, 1) not in state.image_model.calls and state.charged == 6


async def test_a_free_rate_has_no_hold_and_still_delivers(state: State) -> None:
    state.holds.clear()
    assert await run(state) == "succeeded"
    assert state.statuses() == ["ready"] * 4 and state.charges == {}


# Text -------------------------------------------------------------------------------------


async def test_too_few_usable_texts_get_one_corrected_call(state: State) -> None:
    state.copy_writer = FixtureCopyWriter(["wrong_script", 3])
    await run(state)
    assert state.statuses(ItemKind.COPY) == ["ready"] * 3
    first, second = state.copy_writer.calls
    assert first.feedback is None
    assert second.feedback is not None and "language: wrong_script" in second.feedback
    assert [u.outcome for u in state.usage if u.capability == "copy"] == ["ok"] * 2


async def test_one_usable_text_is_kept_and_the_set_is_partial(state: State) -> None:
    state.copy_writer = FixtureCopyWriter([1, "duplicates"])
    assert await run(state) == "succeeded"
    assert state.statuses(ItemKind.COPY) == ["ready", "failed", "failed"]
    assert state.item(ItemKind.COPY, 2).failure_code == "copy_invalid"
    assert len(state.copy_writer.calls) == 2  # never a third call
    assert state.set is not None and state.set.status is SetStatus.PARTIAL
    assert state.campaign.stage == STAGE_REVIEW  # a visual and a text can be reviewed
    assert ("copy_ready", "ready") in state.progress


async def test_texts_that_read_the_same_count_once(state: State) -> None:
    state.copy_writer = FixtureCopyWriter(["duplicates", "duplicates"])
    await run(state)
    assert state.statuses(ItemKind.COPY) == ["ready", "failed", "failed"]


async def test_overlong_text_is_repaired_once_and_recorded(state: State) -> None:
    state.copy_writer = FixtureCopyWriter(["overlong"])
    await run(state)
    assert state.statuses(ItemKind.COPY) == ["ready"] * 3
    version = state.shown(state.item(ItemKind.COPY, 1))
    outcome, findings = state.checks[version.id]
    assert version.origin == "repaired" and outcome == "repaired"
    assert {f.code for f in findings} >= {"too_long", "too_many"}
    assert check_copy(Copy.from_document(version.copy or {}), Objective.SALES) == []
    assert len(state.copy_writer.calls) == 1


async def test_no_usable_text_leaves_the_campaign_at_creative_input(state: State) -> None:
    state.copy_writer = FixtureCopyWriter(["wrong_script", "invalid"])
    assert await run(state) == "succeeded"
    assert state.statuses(ItemKind.COPY) == ["failed"] * 3
    assert {i.failure_code for i in state.texts()} == {"model_output_invalid"}
    assert state.set is not None and state.set.status is SetStatus.PARTIAL
    assert state.campaign.stage == STAGE_INPUT and state.charged == 8  # visuals stay paid
    assert [u.outcome for u in state.usage if u.capability == "copy"] == [
        "ok", "invalid_output"]


async def test_a_copy_writer_that_is_off_makes_no_call_and_no_usage_row(state: State) -> None:
    state.copy_writer = UnavailableCopyWriter()
    await run(state)
    assert {i.failure_code for i in state.texts()} == {"generation_unavailable"}
    assert [u for u in state.usage if u.capability == "copy"] == []


async def test_competitor_notes_reach_the_writer_only_when_there_are_some(state: State) -> None:
    state.references = ("Rival: 50% off everything",)
    await run(state)
    assert state.copy_writer.calls[0].references == ("Rival: 50% off everything",)
    text = state.shown(state.item(ItemKind.COPY, 1)).copy
    assert text is not None and "Unlike the rest." in text["primary_text"]


async def test_the_copy_set_is_charged_once_when_it_has_a_rate(state: State) -> None:
    key = copy_credit_key(state.job_id)
    state.holds[key] = Reservation(uuid4(), key, 1, 1, 0, "held")
    await run(state)
    assert state.charges[key] == 1 and state.charged == 9


async def test_a_single_text_does_not_pay_for_the_copy_set(state: State) -> None:
    key = copy_credit_key(state.job_id)
    state.holds[key] = Reservation(uuid4(), key, 1, 1, 0, "held")
    state.copy_writer = FixtureCopyWriter([1, 0])
    await run(state)
    assert state.statuses(ItemKind.COPY) == ["ready", "failed", "failed"]
    assert state.charges[key] == 0 and state.still_held == []


# Outages and restarts ---------------------------------------------------------------------


async def test_a_busy_model_retries_the_job_and_only_that_slot_runs_again(state: State) -> None:
    state.image_model.plan[(2, 1)] = BUSY
    assert await run(state) == "retrying"
    assert state.retries == ["model_rate_limited"] and state.job is None
    assert state.set is not None and state.set.status is SetStatus.RUNNING
    # The other slots and the text finished and were charged; slot 2 kept its attempt.
    assert state.statuses() == ["ready", "pending", "ready", "ready"]
    assert state.item(ItemKind.VISUAL, 2).attempts == 0 and state.charged == 6
    assert state.still_held == [visual_key(state.job_id, 2)]
    assert state.campaign.stage == STAGE_GENERATING

    del state.image_model.plan[(2, 1)]
    state.again(2)
    assert await run(state) == "succeeded"
    assert state.statuses() == ["ready"] * 4 and state.charged == 8
    # Nothing that had finished ran again: one call per slot, plus slot 2's second.
    assert sorted(state.image_model.calls) == [(1, 1), (2, 1), (2, 1), (3, 1), (4, 1)]
    assert len(state.copy_writer.calls) == 1
    assert len(state.runs) == 1  # both attempts continued the same thread
    second = [u.attempt for u in state.usage
              if u.operation_key == visual_key(state.job_id, 2)]
    assert second == [1, 2]


async def test_an_outage_on_the_last_attempt_closes_the_set_with_what_it_has(
        state: State) -> None:
    state.image_model.plan[(2, 1)] = BUSY
    for attempt in (1, 2):
        state.again(attempt)
        assert await run(state) == "retrying"
    state.again(3)
    assert await run(state) == "succeeded"
    slot = state.item(ItemKind.VISUAL, 2)
    assert (slot.status, slot.failure_code) == (ItemStatus.FAILED, "model_rate_limited")
    assert state.set is not None and state.set.status is SetStatus.COMPLETE
    assert state.charged == 6 and state.still_held == []
    assert state.campaign.stage == STAGE_REVIEW


async def test_a_used_up_daily_limit_ends_the_picture_without_asking_again(
        state: State) -> None:
    state.image_model.plan[(2, 1)] = USED_UP
    assert await run(state) == "succeeded" and state.retries == []
    slot = state.item(ItemKind.VISUAL, 2)
    assert (slot.status, slot.failure_code, slot.attempts) == (
        ItemStatus.FAILED, "model_quota_exhausted", 1)
    assert state.statuses() == ["ready", "failed", "ready", "ready"]
    assert state.charged == 6 and state.still_held == []


async def test_a_busy_copy_writer_retries_without_repeating_the_visuals(state: State) -> None:
    busy = CopyWriterError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
    state.copy_writer = FixtureCopyWriter([busy])
    assert await run(state) == "retrying"
    assert state.statuses() == ["ready"] * 4
    assert state.statuses(ItemKind.COPY) == ["pending"] * 3
    state.again(2)
    assert await run(state) == "succeeded"
    assert len(state.image_model.calls) == 4 and state.charged == 8
    assert [u.outcome for u in state.usage if u.capability == "copy"] == [
        "rate_limited", "ok"]


async def test_a_backup_writes_the_texts_when_the_copy_writer_cannot(state: State) -> None:
    used_up = CopyWriterError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "daily")
    backup = FixtureCopyWriter()
    backup.model = "backup-writer"
    state.copy_writer, state.copy_backups = FixtureCopyWriter([used_up]), (backup,)
    assert await run(state) == "succeeded"
    assert state.statuses(ItemKind.COPY) == ["ready"] * 3 and state.retries == []
    # Both calls are counted, and every text names the model that really wrote it.
    assert [(u.model, u.outcome) for u in state.usage if u.capability == "copy"] == [
        (state.copy_writer.model, "rate_limited"), ("backup-writer", "ok")]
    texts = [state.shown(state.item(ItemKind.COPY, slot)) for slot in (1, 2, 3)]
    assert {text.model for text in texts} == {"backup-writer"}
    assert state.charged == 8


async def test_a_used_up_daily_quota_ends_the_text_without_asking_again(state: State) -> None:
    used_up = CopyWriterError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "daily")
    state.copy_writer = FixtureCopyWriter([used_up])
    assert await run(state) == "succeeded"
    assert len(state.copy_writer.calls) == 1 and state.retries == []
    assert state.statuses() == ["ready"] * 4
    texts = [state.item(ItemKind.COPY, slot) for slot in (1, 2, 3)]
    assert {(i.status, i.failure_code) for i in texts} == {
        (ItemStatus.FAILED, "model_quota_exhausted")}
    assert failure_message("model_quota_exhausted") == (
        "AdAura has reached its limit for today. Try again tomorrow.")


async def test_a_storage_outage_gives_the_attempt_back(state: State) -> None:
    state.storage.fail["upload"] = [StorageUnavailable("down")]
    assert await run(state, slot_concurrency=1) == "retrying"
    assert state.retries == ["storage_unavailable"]
    pending = [i for i in state.visuals() if i.status is ItemStatus.PENDING]
    assert len(pending) == 1 and pending[0].attempts == 0
    state.again(2)
    assert await run(state, slot_concurrency=1) == "succeeded"
    assert state.statuses() == ["ready"] * 4 and state.charged == 8


async def test_a_product_picture_that_is_gone_ends_the_set(state: State) -> None:
    del state.storage.files[PRODUCT_KEY]
    assert await run(state) == "failed"
    assert state.set is not None and state.set.status is SetStatus.FAILED
    assert state.code == "inputs_changed" and state.charged == 0 and state.still_held == []
    assert state.image_model.calls == [] and state.retries == []


async def test_a_call_that_hangs_is_cut_off_and_metered(state: State) -> None:
    state.image_model.delay = 0.3
    assert await run(state, call_timeout=0.02) == "retrying"
    assert state.retries == ["model_unavailable"]
    assert {u.outcome for u in state.usage if u.capability == "image"} == {"error"}
    assert all(i.attempts == 0 for i in state.visuals())  # an outage is not the slot's fault


async def test_an_attempt_over_its_time_limit_is_retried_with_nothing_lost(
        state: State) -> None:
    state.image_model.delay = 0.3
    assert await run(state, attempt_timeout=0.05) == "retrying"
    assert state.retries == ["timed_out"]
    assert all(i.attempts == 0 for i in state.visuals()) and state.charged == 0
    state.image_model.delay = 0.0
    state.again(2)
    assert await run(state) == "succeeded"
    assert state.statuses() == ["ready"] * 4 and state.charged == 8


async def test_a_picture_stored_before_the_worker_died_is_reused(state: State) -> None:
    """The worker was killed after slot 1 was stored and charged, and the thread's own record
    is gone too. The job is delivered again: slot 1 keeps its version, and is not generated or
    charged a second time."""
    for slot in (2, 3, 4):
        state.image_model.plan[(slot, 1)] = BUSY
    assert await run(state) == "retrying"
    kept = state.shown(state.item(ItemKind.VISUAL, 1))
    state.image_model.plan.clear()
    state.saver = InMemorySaver()
    state.run_status.clear()
    state.again(2)
    assert await run(state) == "succeeded"
    assert state.shown(state.item(ItemKind.VISUAL, 1)).id == kept.id
    assert state.image_model.calls.count((1, 1)) == 1 and len(state.copy_writer.calls) == 1
    assert state.charged == 8 and len(state.assets) == 4


async def test_a_duplicate_message_does_nothing(state: State) -> None:
    assert await run(state) == "succeeded"
    assert await run(state) == "duplicate"
    assert len(state.image_model.calls) == 4 and state.charged == 8


async def test_a_set_closed_elsewhere_releases_what_is_held_and_generates_nothing(
        state: State) -> None:
    assert state.set is not None
    state.set = replace(state.set, status=SetStatus.PARTIAL)
    assert await run(state) == "succeeded"
    assert state.image_model.calls == [] and state.charged == 0 and state.still_held == []


async def test_a_set_running_under_another_job_is_left_alone(state: State) -> None:
    assert state.set is not None
    old = state.job_id
    state.set = replace(state.set, job_id=uuid4())
    assert await generation(state).generate_set(BUSINESS, old, state.set.id) == "failed"
    assert state.code == "gone" and state.image_model.calls == []
    assert state.set.status is SetStatus.RUNNING and state.still_held == []


# Changes during the run -------------------------------------------------------------------


async def test_a_read_only_business_generates_nothing(state: State) -> None:
    state.writable = False
    assert await run(state) == "failed"
    assert state.image_model.calls == [] and state.copy_writer.calls == []
    assert state.set is not None and state.set.status is SetStatus.FAILED
    assert state.code == "read_only" and state.charged == 0 and state.still_held == []
    assert {i.failure_code for i in state.items.values()} == {"read_only"}
    assert state.campaign.stage == STAGE_INPUT


async def test_inputs_changed_before_the_start_make_the_set_stale(state: State) -> None:
    state.campaign = replace(state.campaign, images=(PRODUCT, uuid4()))
    assert await run(state) == "failed"
    assert state.image_model.calls == []
    assert state.set is not None and state.set.status is SetStatus.STALE
    assert state.code == "inputs_changed" and state.charged == 0
    assert state.campaign.stage == STAGE_INPUT


async def test_inputs_changed_during_the_run_keep_the_charges_but_not_the_review(
        state: State) -> None:
    def change(calls: int) -> None:
        if calls == 4:
            state.campaign = replace(state.campaign, primary_image=uuid4())

    state.after_call = change
    assert await run(state) == "failed"
    assert state.set is not None and state.set.status is SetStatus.STALE
    assert state.code == "inputs_changed"
    assert state.charged == 8  # the pictures were delivered, so they are paid for
    assert state.campaign.stage == STAGE_INPUT and state.still_held == []


async def test_a_cap_reached_mid_run_ends_the_remaining_slots(state: State) -> None:
    def cap(calls: int) -> None:
        if calls == 2:
            state.spend = Spend(0, 5_000_000, 0)

    state.after_call = cap
    assert await run(state, slot_concurrency=1) == "succeeded"
    by_status = sorted((i.status.value, i.failure_code) for i in state.visuals())
    assert by_status == [("failed", "ai_budget_reached")] * 2 + [("ready", None)] * 2
    assert len(state.image_model.calls) == 2  # the call in flight finished; no new one began
    assert state.charged == 4 and state.still_held == []
    assert state.set is not None and state.set.status is SetStatus.PARTIAL


async def test_the_global_cap_is_logged_for_an_operator(
        state: State, caplog: pytest.LogCaptureFixture) -> None:
    state.spend = Spend(0, 0, 50_000_000)
    await run(state)
    assert {i.failure_code for i in state.items.values()} == {"ai_paused"}
    assert "ai_global_cap_reached" in caplog.text and state.image_model.calls == []


# Retry missing ----------------------------------------------------------------------------


async def test_retry_missing_redoes_only_the_missing_slots_under_new_keys(state: State) -> None:
    for slot in (3, 4):
        state.image_model.plan[(slot, 1)] = state.image_model.plan[(slot, 2)] = REFUSED
    await run(state)
    assert state.set is not None and state.set.status is SetStatus.PARTIAL
    first_job, kept = state.job_id, state.shown(state.item(ItemKind.VISUAL, 1))
    assert state.charged == 4

    second = state.retry_missing()
    state.image_model.plan.clear()
    assert await run(state) == "succeeded"
    assert state.set.status is SetStatus.COMPLETE and state.statuses() == ["ready"] * 4
    assert state.shown(state.item(ItemKind.VISUAL, 1)).id == kept.id
    assert state.shown(state.item(ItemKind.VISUAL, 3)).operation_key == visual_key(second, 3)
    assert state.image_model.calls.count((1, 1)) == 1
    assert len(state.copy_writer.calls) == 1  # three texts already existed
    # A recovered set costs what a first-time success would have: 4 visuals at 2.
    assert state.charged == 8 and state.still_held == []
    assert state.charges[visual_key(first_job, 3)] == 0
    assert len(state.runs) == 2  # the retry is a new job with its own thread
    assert state.message == "4 of 4 visuals and 3 text variants are ready."


async def test_retrying_text_fills_only_the_empty_copy_slots(state: State) -> None:
    state.copy_writer = FixtureCopyWriter([1, 0])
    await run(state)
    kept = state.shown(state.item(ItemKind.COPY, 1))
    state.retry_missing()
    assert await run(state) == "succeeded"
    assert state.statuses(ItemKind.COPY) == ["ready"] * 3
    assert state.shown(state.item(ItemKind.COPY, 1)).id == kept.id
    texts = [Copy.from_document(state.shown(i).copy or {}).text for i in state.texts()]
    assert len(set(texts)) == 3  # the new texts differ from the one already kept
    assert state.image_model.calls.count((1, 1)) == 1 and state.charged == 8
