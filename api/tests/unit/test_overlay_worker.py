"""The overlay worker (FR-050) and the sweep that closes a set whose job died for good."""

import io
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from generation_worker_state import BUSINESS, State, generation, install, run
from PIL import Image

from adaura.adapters import image_processing
from adaura.adapters.generations import OverlayJob
from adaura.adapters.models import OrphanedGeneration
from adaura.adapters.storage import StorageUnavailable
from adaura.domain.campaigns.jobs import JobStatus
from adaura.domain.creative.generation import (
    STAGE_INPUT,
    STAGE_REVIEW,
    ItemKind,
    ItemStatus,
    SetStatus,
    overlay_key,
)
from adaura.domain.creative.overlays import Overlay, OverlayKind
from adaura.workers import creative as creative_worker
from adaura.workers import generation as worker

pytestmark = pytest.mark.anyio
DISCOUNT = Overlay(OverlayKind.DISCOUNT, "30% OFF")


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
async def state(monkeypatch: pytest.MonkeyPatch) -> State:
    """A finished set: four visuals and three texts."""
    s = State()
    install(s, monkeypatch)
    assert await run(s) == "succeeded"
    return s


async def draw(s: State, overlay: Overlay = DISCOUNT, slot: int = 1) -> tuple[str, UUID]:
    """Queue an overlay for the version a slot shows now, and run its job."""
    item = s.item(ItemKind.VISUAL, slot)
    assert item.current_version_id is not None
    s.overlay_job = OverlayJob(item.id, item.current_version_id, overlay)
    s.job_id, s.job, s.code, s.message = uuid4(), None, None, None
    s.again(1)
    return await generation(s).render_overlay(BUSINESS, s.job_id), s.job_id


async def test_an_overlay_is_a_new_version_of_the_same_slot(state: State) -> None:
    before = state.shown(state.item(ItemKind.VISUAL, 1))
    calls, charged = len(state.image_model.calls), state.charged
    outcome, job = await draw(state)
    assert outcome == "succeeded" and state.message == "The overlay was added."
    version = state.shown(state.item(ItemKind.VISUAL, 1))
    assert version.id != before.id and version.parent_version_id == before.id
    assert (version.origin, version.operation_key) == ("overlay", overlay_key(job))
    assert version.overlays == (DISCOUNT,) and version.model is None
    assert (version.width, version.height, version.aspect) == (1080, 1350, "4:5")
    assert version.asset_id == worker.overlay_asset_id(job)
    stored = state.storage.files[state.assets[version.asset_id]["clean_key"]]
    assert Image.open(io.BytesIO(stored)).size == (1080, 1350)
    assert stored != state.storage.files[state.assets[before.asset_id]["clean_key"]]
    assert state.checks[version.id] == ("passed", ())
    # Drawn by our own code: no model call, no charge, and the other slots are untouched.
    assert len(state.image_model.calls) == calls and state.charged == charged
    assert state.shown(state.item(ItemKind.VISUAL, 2)).origin == "repaired"


async def test_a_second_overlay_is_added_and_a_replaced_one_does_not_stay(state: State) -> None:
    base = state.shown(state.item(ItemKind.VISUAL, 1))
    await draw(state)
    await draw(state, Overlay(OverlayKind.CTA, "Shop now"))
    both = state.shown(state.item(ItemKind.VISUAL, 1))
    assert both.overlays == (DISCOUNT, Overlay(OverlayKind.CTA, "Shop now"))
    assert both.parent_version_id == base.id  # always drawn on the picture the model made

    await draw(state, Overlay(OverlayKind.DISCOUNT, "50% OFF"))
    replaced = state.shown(state.item(ItemKind.VISUAL, 1))
    assert [o.text for o in replaced.overlays] == ["50% OFF", "Shop now"]
    assert replaced.parent_version_id == base.id


async def test_text_that_cannot_fit_fails_and_changes_nothing(state: State) -> None:
    before = state.shown(state.item(ItemKind.VISUAL, 1))
    long = Overlay(OverlayKind.DISCOUNT, "W" * 40)
    outcome, _ = await draw(state, long)
    assert outcome == "failed" and state.code == "overlay_too_long"
    assert state.shown(state.item(ItemKind.VISUAL, 1)).id == before.id
    assert state.retries == []


async def test_urdu_is_refused_when_it_cannot_be_shaped(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(image_processing, "shaping_available", lambda: False)
    before = state.shown(state.item(ItemKind.VISUAL, 1))
    outcome, _ = await draw(state, Overlay(OverlayKind.LIMITED_OFFER, "محدود پیشکش"))
    assert outcome == "failed" and state.code == "urdu_not_supported"
    assert state.shown(state.item(ItemKind.VISUAL, 1)).id == before.id


async def test_an_overlay_for_a_version_no_longer_shown_is_stale(state: State) -> None:
    item = state.item(ItemKind.VISUAL, 1)
    first = item.current_version_id
    assert first is not None
    await draw(state)
    # A second request was made against the version shown before the first overlay landed.
    state.overlay_job = OverlayJob(item.id, first, Overlay(OverlayKind.CTA, "Shop now"))
    state.job_id, state.job, state.code = uuid4(), None, None
    state.again(1)
    assert await generation(state).render_overlay(BUSINESS, state.job_id) == "failed"
    assert state.code == "stale_version"
    assert state.shown(state.item(ItemKind.VISUAL, 1)).overlays == (DISCOUNT,)


@pytest.mark.parametrize("status", [SetStatus.RUNNING, SetStatus.STALE])
async def test_no_overlay_on_a_set_that_is_running_or_stale(
        state: State, status: SetStatus) -> None:
    assert state.set is not None
    state.set = replace(state.set, status=status)
    outcome, _ = await draw(state)
    assert outcome == "failed" and state.code == "stale_version"


async def test_no_overlay_on_a_slot_without_a_picture(state: State) -> None:
    item = state.item(ItemKind.VISUAL, 1)
    version = item.current_version_id
    assert version is not None
    state.items[item.id] = replace(item, status=ItemStatus.FAILED)
    state.overlay_job = OverlayJob(item.id, version, DISCOUNT)
    state.job_id, state.job, state.code = uuid4(), None, None
    state.again(1)
    assert await generation(state).render_overlay(BUSINESS, state.job_id) == "failed"
    assert state.code == "stale_version"


async def test_an_overlay_message_delivered_twice_draws_once(state: State) -> None:
    outcome, job = await draw(state)
    assert outcome == "succeeded"
    shown, uploads = state.shown(state.item(ItemKind.VISUAL, 1)), len(state.storage.files)
    assert await generation(state).render_overlay(BUSINESS, job) == "duplicate"
    # The job write was lost and the message came again: the stored version is found.
    state.job = None
    state.again(2)
    assert await generation(state).render_overlay(BUSINESS, job) == "succeeded"
    assert state.shown(state.item(ItemKind.VISUAL, 1)).id == shown.id
    assert len(state.storage.files) == uploads


async def test_a_storage_outage_retries_the_overlay(state: State) -> None:
    state.storage.fail["download"] = [StorageUnavailable("down")]
    outcome, job = await draw(state)
    assert outcome == "retrying" and state.retries == ["storage_unavailable"]
    state.again(2)
    assert await generation(state).render_overlay(BUSINESS, job) == "succeeded"
    assert state.shown(state.item(ItemKind.VISUAL, 1)).overlays == (DISCOUNT,)


async def test_a_picture_removed_from_storage_is_stale(state: State) -> None:
    version = state.shown(state.item(ItemKind.VISUAL, 1))
    del state.storage.files[state.assets[version.asset_id]["clean_key"]]
    outcome, _ = await draw(state)
    assert outcome == "failed" and state.code == "stale_version"


async def test_an_overlay_whose_job_or_slot_is_gone_fails_as_gone(state: State) -> None:
    state.overlay_job = None
    state.job_id, state.job, state.code = uuid4(), None, None
    state.again(1)
    assert await generation(state).render_overlay(BUSINESS, state.job_id) == "failed"
    assert state.code == "gone"


# A set whose job died for good ----------------------------------------------------------


async def sweep(s: State, monkeypatch: pytest.MonkeyPatch) -> dict[str, int]:
    assert s.set is not None
    orphan = OrphanedGeneration(BUSINESS, "set", s.set.id)

    async def orphans(pool: Any, limit: int) -> list[OrphanedGeneration]:
        return [orphan]

    async def no_holds(pool: Any, limit: int) -> list[Any]:
        return []

    monkeypatch.setattr(creative_worker, "orphaned_generations", orphans)
    monkeypatch.setattr(creative_worker, "orphaned_reservations", no_holds)
    return await creative_worker.reconcile_reservations(None)  # type: ignore[arg-type]


@pytest.fixture
def stuck(monkeypatch: pytest.MonkeyPatch) -> State:
    """Two visuals and the texts were delivered and charged; then the worker died."""
    s = State()
    install(s, monkeypatch)
    return s


async def halfway(s: State) -> None:
    busy = worker.ImageModelError(worker.FailureClass.RATE_LIMITED, "model_rate_limited", "b")
    for slot in (3, 4):
        s.image_model.plan[(slot, 1)] = busy
    assert await run(s) == "retrying"
    assert s.statuses() == ["ready", "ready", "pending", "pending"] and s.charged == 4


async def test_a_set_whose_job_failed_is_closed_from_what_it_delivered(
        stuck: State, monkeypatch: pytest.MonkeyPatch) -> None:
    await halfway(stuck)
    stuck.orphan_job_status = "failed"
    counts = await sweep(stuck, monkeypatch)
    assert counts["generations"] == 1 and counts["errors"] == 0
    assert stuck.set is not None and stuck.set.status is SetStatus.PARTIAL
    assert stuck.statuses() == ["ready", "ready", "failed", "failed"]
    assert {i.failure_code for i in stuck.visuals() if i.status is ItemStatus.FAILED} == {
        "attempts_exhausted"}
    # Delivered slots stay charged, the rest is released, and the campaign can be reviewed.
    assert stuck.charged == 4 and stuck.still_held == []
    assert stuck.campaign.stage == STAGE_REVIEW
    # A second sweep finds a closed set and changes nothing.
    await sweep(stuck, monkeypatch)
    assert stuck.charged == 4 and stuck.set.status is SetStatus.PARTIAL


@pytest.mark.parametrize("status", ["queued", "running", "retrying"])
async def test_a_set_whose_job_is_still_alive_is_never_touched(
        stuck: State, monkeypatch: pytest.MonkeyPatch, status: str) -> None:
    await halfway(stuck)
    stuck.orphan_job_status = status
    await sweep(stuck, monkeypatch)
    assert stuck.set is not None and stuck.set.status is SetStatus.RUNNING
    assert stuck.statuses() == ["ready", "ready", "pending", "pending"]
    assert len(stuck.still_held) == 2


async def test_a_set_with_nothing_delivered_is_closed_as_failed(
        stuck: State, monkeypatch: pytest.MonkeyPatch) -> None:
    counts = await sweep(stuck, monkeypatch)
    assert counts["generations"] == 1
    assert stuck.set is not None and stuck.set.status is SetStatus.FAILED
    assert stuck.charged == 0 and stuck.still_held == []
    assert stuck.campaign.stage == STAGE_INPUT and stuck.job is None  # the job row is not ours


async def test_one_bad_set_does_not_stop_the_sweep(
        stuck: State, monkeypatch: pytest.MonkeyPatch) -> None:
    async def broken(*args: Any) -> bool:
        raise RuntimeError("database gone")

    monkeypatch.setattr(creative_worker, "close_orphaned_set", broken)
    counts = await sweep(stuck, monkeypatch)
    assert counts == {"generations": 0, "holds": 0, "errors": 1}
    assert JobStatus.FAILED is not stuck.job
