"""Scheduler ticks run when due, survive a failing tick and never run early."""

from typing import Any

import pytest

from adaura.workers.scheduler import Periodic, default_ticks, run_due

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


async def test_ticks_run_when_due_and_then_wait_their_interval() -> None:
    calls: list[str] = []

    async def tick(pool: Any) -> None:
        calls.append("a")

    ticks = [Periodic("a", 60.0, tick)]
    assert await run_due(None, ticks, 100.0) == ["a"]  # type: ignore[arg-type]
    assert await run_due(None, ticks, 159.0) == []  # type: ignore[arg-type]
    assert await run_due(None, ticks, 160.0) == ["a"]  # type: ignore[arg-type]
    assert calls == ["a", "a"]


async def test_a_failing_tick_does_not_stop_the_others() -> None:
    async def broken(pool: Any) -> None:
        raise RuntimeError("down")

    async def fine(pool: Any) -> None:
        return None

    ticks = [Periodic("broken", 10.0, broken), Periodic("fine", 10.0, fine)]
    assert await run_due(None, ticks, 0.0) == ["fine"]  # type: ignore[arg-type]
    assert ticks[0].due == 10.0  # retried next interval, not in a tight loop


def test_default_ticks_cover_reconcile_purge_and_occasion_alerts() -> None:
    assert {t.name for t in default_ticks()} == {"reconcile_jobs", "purge_keys",
                                                 "occasion_alerts"}


async def test_the_upload_sweep_runs_only_with_storage(monkeypatch: pytest.MonkeyPatch) -> None:
    from adaura.adapters.storage import UnavailableStorage
    from adaura.workers import scheduler

    seen: list[object] = []

    async def sweep(pool: Any, storage: Any) -> dict[str, int]:
        seen.append(storage)
        return {}

    monkeypatch.setattr(scheduler, "sweep_uploads", sweep)
    storage = UnavailableStorage()
    ticks = default_ticks(storage)
    assert [t.name for t in ticks][-1] == "sweep_uploads" and ticks[-1].every == 900.0
    assert "sweep_uploads" in await run_due(None, ticks, 0.0)  # type: ignore[arg-type]
    assert seen == [storage]
