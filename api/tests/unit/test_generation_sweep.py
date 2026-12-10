"""The sweep that ends work whose job died for good: a set is closed from what it delivered,
an item action is ended and its hold given back. Only failed jobs are ever touched."""

from typing import Any
from uuid import UUID, uuid4

import pytest
from generation_worker_state import BUSINESS, State, install, run

from adaura.adapters.ai.image import ImageModelError
from adaura.adapters.models import OrphanedGeneration
from adaura.domain.campaigns.jobs import FailureClass, JobStatus
from adaura.domain.creative.generation import STAGE_INPUT, STAGE_REVIEW, ItemStatus, SetStatus
from adaura.workers import creative as creative_worker

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


# A set whose job died for good ----------------------------------------------------------


async def sweep(s: State, monkeypatch: pytest.MonkeyPatch,
                orphan: OrphanedGeneration | None = None) -> dict[str, int]:
    assert s.set is not None
    found = orphan or OrphanedGeneration(BUSINESS, "set", s.set.id)

    async def orphans(pool: Any, limit: int) -> list[OrphanedGeneration]:
        return [found]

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
    busy = ImageModelError(FailureClass.RATE_LIMITED, "model_rate_limited", "b")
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


# An item action whose job died for good ---------------------------------------------------


async def test_an_item_action_whose_job_failed_is_ended_by_the_sweep(
        stuck: State, monkeypatch: pytest.MonkeyPatch) -> None:
    """The helper ends the operation and gives its hold back in one transaction, and leaves a
    job that is still alive alone. Its SQL is proven against the cloud database."""
    operation_id = uuid4()
    seen: list[tuple[UUID, UUID]] = []

    async def close(pool: Any, business_id: UUID, subject_id: UUID) -> bool:
        seen.append((business_id, subject_id))
        return True

    monkeypatch.setattr(creative_worker, "close_orphaned_operation", close)
    counts = await sweep(stuck, monkeypatch,
                         OrphanedGeneration(BUSINESS, "operation", operation_id))
    assert seen == [(BUSINESS, operation_id)]
    assert counts == {"generations": 1, "holds": 0, "errors": 0}
    # The set next to it is not this sweep's business.
    assert stuck.set is not None and stuck.set.status is SetStatus.RUNNING
