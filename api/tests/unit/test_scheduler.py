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
    assert {t.name for t in default_ticks()} == {"reconcile_jobs", "reconcile_reviews",
                                                 "purge_keys", "occasion_alerts",
                                                 "reconcile_holds", "purge_history",
                                                 "paddle_inbox_sweep"}
    # The daily Paddle readback needs a Paddle client (D52).
    assert "reconcile_subscriptions" in {t.name for t in default_ticks(paddle=object())}  # type: ignore[arg-type]
    # A failed review waits for its own retry time, so the pass that looks for it is frequent.
    reviews = next(t for t in default_ticks() if t.name == "reconcile_reviews")
    assert reviews.every == 60.0
    history = next(t for t in default_ticks() if t.name == "purge_history")
    assert history.every == 86_400.0
    holds = next(t for t in default_ticks() if t.name == "reconcile_holds")
    assert holds.every == 300.0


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
    assert [t.name for t in ticks][-2:] == ["sweep_uploads", "purge_models"]
    assert (ticks[-2].every, ticks[-1].every) == (900.0, 86_400.0)
    assert "sweep_uploads" in await run_due(None, ticks, 0.0)  # type: ignore[arg-type]
    assert seen == [storage]


async def test_the_hold_reconciler_and_the_model_purge_are_wired(
        monkeypatch: pytest.MonkeyPatch) -> None:
    from adaura.adapters.storage import UnavailableStorage
    from adaura.workers import scheduler

    seen: list[tuple[str, object]] = []

    async def reconcile(pool: Any) -> dict[str, int]:
        seen.append(("holds", pool))
        return {}

    async def purge(pool: Any, storage: Any) -> dict[str, int]:
        seen.append(("purge", storage))
        return {}

    async def quiet(*args: Any, **kwargs: Any) -> dict[str, int]:
        return {}

    monkeypatch.setattr(scheduler, "reconcile_reservations", reconcile)
    monkeypatch.setattr(scheduler, "purge_archived_models", purge)
    monkeypatch.setattr(scheduler, "sweep_uploads", quiet)
    storage = UnavailableStorage()
    wanted = [t for t in default_ticks(storage) if t.name in ("reconcile_holds", "purge_models")]
    assert set(await run_due(None, wanted, 0.0)) == {"reconcile_holds", "purge_models"}  # type: ignore[arg-type]
    assert seen == [("holds", None), ("purge", storage)]
    assert "purge_models" not in {t.name for t in default_ticks()}


async def test_a_broker_that_cannot_connect_at_first_is_started_again() -> None:
    """One slow Redis connection at start must not stop the relay and every sweep with it."""
    from adaura.workers.startup import STARTUP_ATTEMPTS, start_brokers

    class Flaky:
        def __init__(self, failures: int) -> None:
            self.failures, self.calls = failures, 0

        async def startup(self) -> None:
            self.calls += 1
            if self.calls <= self.failures:
                raise TimeoutError

    waits: list[float] = []

    async def pause(seconds: float) -> None:
        waits.append(seconds)

    ready, late, dead = Flaky(0), Flaky(2), Flaky(99)
    await start_brokers([ready, late], pause=pause)
    assert (ready.calls, late.calls, waits) == (1, 3, [1.0, 2.0])
    with pytest.raises(TimeoutError):
        await start_brokers([dead], pause=pause)
    assert dead.calls == STARTUP_ATTEMPTS
