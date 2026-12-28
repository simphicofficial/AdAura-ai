"""Scheduler ticks run when due, survive a failing tick and never run early."""

import asyncio
import contextlib
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest

from adaura.workers import scheduler
from adaura.workers.occasion_emails import Site
from adaura.workers.scheduler import Periodic, default_ticks, lead, run_due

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


async def test_a_daily_tick_that_failed_is_tried_again_within_minutes(
        caplog: pytest.LogCaptureFixture) -> None:
    answers: list[Exception | None] = [ConnectionError("a short outage"), None]

    async def sweep(_: object) -> None:
        if error := answers.pop(0):
            raise error

    ticks = [Periodic("daily", 86_400, sweep)]
    assert await run_due(None, ticks, 0.0) == []  # type: ignore[arg-type]
    assert "tick_failed name=daily error=ConnectionError" in caplog.text
    # Often enough for the alert, which waits for three failures within 15 minutes.
    assert await run_due(None, ticks, 15 * 60 / 4) == ["daily"]  # type: ignore[arg-type]
    assert await run_due(None, ticks, 86_400) == []  # type: ignore[arg-type]


async def test_an_interrupted_tick_is_due_again_at_once() -> None:
    async def slow(pool: Any) -> None:
        await asyncio.Event().wait()

    ticks = [Periodic("daily", 86_400.0, slow)]
    round_ = asyncio.create_task(run_due(None, ticks, 50.0))  # type: ignore[arg-type]
    await asyncio.sleep(0)
    round_.cancel()
    with pytest.raises(asyncio.CancelledError):
        await round_
    assert ticks[0].due == 50.0


@pytest.mark.parametrize(("result", "told"), [("failed", 1), ("requeued", 0), ("skipped", 0)])
async def test_work_whose_worker_died_for_good_is_reported(
        monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, result: str,
        told: int) -> None:
    notified: list[UUID] = []

    @contextlib.asynccontextmanager
    async def transaction(pool: Any, business_id: UUID) -> AsyncIterator[object]:
        yield object()

    async def requeue(conn: Any, job_id: UUID, generation: str) -> str:
        return result

    async def notify(conn: Any, job_id: UUID) -> None:
        notified.append(job_id)

    monkeypatch.setattr(scheduler, "business_transaction", transaction)
    monkeypatch.setattr(scheduler, "requeue_stalled", requeue)
    monkeypatch.setattr(scheduler, "notify_job_outcome", notify)
    job = uuid4()
    assert await scheduler.recover_job(None, uuid4(), job, "g1") == result  # type: ignore[arg-type]
    assert notified == [job] * told and caplog.text.count("work_lost") == told


def test_default_ticks_cover_reconcile_purge_and_occasion_alerts() -> None:
    assert {t.name for t in default_ticks()} == {"reconcile_jobs", "reconcile_reviews",
                                                 "purge_keys", "occasion_alerts",
                                                 "reconcile_holds", "purge_history",
                                                 "paddle_inbox_sweep"}
    # The daily Paddle readback needs a Paddle client (D52).
    assert "reconcile_subscriptions" in {t.name for t in default_ticks(paddle=object())}  # type: ignore[arg-type]
    # Emails are written and handed out only when there is a site to link to (D56).
    site = {t.name: t.every for t in default_ticks(site=Site("https://app.example"))}
    assert (site["occasion_emails"], site["queue_emails"]) == (3600.0, 60.0)
    # A failed review waits for its own retry time, so the pass that looks for it is frequent.
    reviews = next(t for t in default_ticks() if t.name == "reconcile_reviews")
    assert reviews.every == 60.0
    history = next(t for t in default_ticks() if t.name == "purge_history")
    assert history.every == 86_400.0
    holds = next(t for t in default_ticks() if t.name == "reconcile_holds")
    assert holds.every == 300.0


async def test_the_upload_sweep_runs_only_with_storage(monkeypatch: pytest.MonkeyPatch) -> None:
    from adaura.adapters.storage import UnavailableStorage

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


class Loop:
    """``lead`` with a counted lease and relay, and time shortened a hundredfold."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch,
                 holds: Callable[[int], bool] = bool) -> None:
        monkeypatch.setattr(scheduler, "IDLE_SECONDS", 0.01)
        monkeypatch.setattr(scheduler, "LEASE_TTL", timedelta(seconds=0.09))
        monkeypatch.setattr(scheduler, "TICK_GRACE_SECONDS", 0.05, raising=False)
        self.stopped = asyncio.Event()
        self.leases = self.passes = 0
        self._holds = holds

    async def acquire(self) -> bool:
        self.leases += 1
        return self._holds(self.leases)

    async def deliver(self) -> int:
        self.passes += 1
        return 0

    async def run(self, tick: Callable[[float], Awaitable[object]],
                  until: Callable[[], bool]) -> bool:
        """Run until ``until`` is true. Fails after two seconds."""
        running = asyncio.create_task(lead(self.stopped, self.acquire, self.deliver, tick))
        try:
            async with asyncio.timeout(2):
                while not until():  # noqa: ASYNC110 -- the condition is the caller's
                    await asyncio.sleep(0.005)
                self.stopped.set()
                return await running
        finally:
            running.cancel()


async def test_new_work_and_the_lease_do_not_wait_for_a_slow_tick(
        monkeypatch: pytest.MonkeyPatch) -> None:
    """25 December 2026: a job saved just after a start waited two minutes for the ticks."""
    loop, started = Loop(monkeypatch), 0

    async def slow(now: float) -> None:
        nonlocal started
        started += 1
        await asyncio.Event().wait()

    assert await loop.run(slow, lambda: loop.passes >= 10 and loop.leases >= 3)
    assert started == 1  # and a second round never starts beside the first


async def test_ticks_run_again_after_a_round_ends(monkeypatch: pytest.MonkeyPatch) -> None:
    loop, rounds = Loop(monkeypatch), 0

    async def quick(now: float) -> None:
        nonlocal rounds
        rounds += 1

    await loop.run(quick, lambda: rounds >= 3)


async def test_a_standby_sends_nothing_and_runs_no_tick(monkeypatch: pytest.MonkeyPatch) -> None:
    loop, rounds = Loop(monkeypatch, holds=lambda n: False), 0

    async def tick(now: float) -> None:
        nonlocal rounds
        rounds += 1

    assert not await loop.run(tick, lambda: loop.leases >= 3)
    assert (loop.passes, rounds) == (0, 0)


async def test_a_lost_lease_stops_the_tick_that_is_running(
        monkeypatch: pytest.MonkeyPatch) -> None:
    """The next leader runs the ticks, so the old one must not go on beside it."""
    loop, ended = Loop(monkeypatch, holds=lambda n: n < 3), 0

    async def slow(now: float) -> None:
        nonlocal ended
        try:
            await asyncio.Event().wait()
        finally:
            ended += 1

    assert not await loop.run(slow, lambda: ended == 1)


@pytest.mark.parametrize(("seconds", "finishes"), [(0.02, True), (60.0, False)])
async def test_stopping_gives_a_tick_a_moment_and_then_ends_it(
        monkeypatch: pytest.MonkeyPatch, seconds: float, finishes: bool) -> None:
    loop, state = Loop(monkeypatch), "waiting"

    async def tick(now: float) -> None:
        nonlocal state
        state = "running"
        try:
            await asyncio.sleep(seconds)
            state = "finished"
        except asyncio.CancelledError:
            state = "cancelled"
            raise

    await loop.run(tick, lambda: state != "waiting")
    assert state == ("finished" if finishes else "cancelled")
