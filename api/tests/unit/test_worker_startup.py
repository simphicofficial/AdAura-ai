"""Worker start-up retries and the scheduler's queue-health heartbeat (D45 deployment)."""

import asyncio
import functools
import logging
from typing import Any

import pytest
from redis.exceptions import ResponseError

from adaura.workers.health import heartbeat, queue_depths
from adaura.workers.run import consume
from adaura.workers.startup import start_brokers

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


async def no_wait(seconds: float) -> None:
    return None


class Broker:
    def __init__(self, failures: int, events: list[Any]) -> None:
        self.failures, self.calls, self.events = failures, 0, events

    async def startup(self) -> None:
        self.calls += 1
        self.events.append("startup")
        if self.calls <= self.failures:
            raise ConnectionError

    async def shutdown(self) -> None:
        self.events.append("shutdown")


def receiver_for(events: list[Any]) -> type:
    class Receiver:
        def __init__(self, broker: object, **options: Any) -> None:
            self.options = options

        async def listen(self, stopped: asyncio.Event) -> None:
            events.append(("listen", self.options["run_startup"]))

    return Receiver


async def test_a_worker_retries_its_broker_start_before_listening() -> None:
    """VM-B's workers may start before VM-A's Redis answers."""
    events: list[Any] = []
    start = functools.partial(start_brokers, pause=no_wait)
    await consume(Broker(2, events), asyncio.Event(), receiver=receiver_for(events), start=start)
    assert events == ["startup", "startup", "startup", ("listen", False), "shutdown"]


async def test_a_worker_whose_redis_stays_away_exits_without_listening() -> None:
    events: list[Any] = []
    start = functools.partial(start_brokers, pause=no_wait)
    with pytest.raises(ConnectionError):
        await consume(Broker(99, events), asyncio.Event(), receiver=receiver_for(events),
                      start=start)
    assert ("listen", False) not in events


class FakeRedis:
    async def xinfo_groups(self, name: str) -> list[dict[str, Any]]:
        if name == "p:batch":
            raise ResponseError("ERR no such key")
        return [
            {"name": b"other", "pending": 9, "lag": 9, "consumers": 3},
            {"name": b"interactive", "pending": 2, "lag": 5, "consumers": 1},
        ]


async def test_queue_depths_report_waiting_and_running_messages_per_pool() -> None:
    depths = await queue_depths(FakeRedis(), "p", ["interactive", "batch"])  # type: ignore[arg-type]
    assert depths == {"interactive": {"waiting": 5, "running": 2, "consumers": 1}, "batch": None}


async def test_the_heartbeat_logs_one_line_with_the_queues(
    caplog: pytest.LogCaptureFixture,
) -> None:
    tick = heartbeat(FakeRedis(), "p", ["interactive"], "host:1:abc")  # type: ignore[arg-type]
    with caplog.at_level(logging.INFO, logger="adaura.scheduler"):
        await tick(None)  # type: ignore[arg-type]
    [record] = [r for r in caplog.records if r.getMessage() == "scheduler heartbeat"]
    assert record.holder == "host:1:abc"  # type: ignore[attr-defined]
    assert record.queues == {"interactive": {"waiting": 5, "running": 2, "consumers": 1}}  # type: ignore[attr-defined]
