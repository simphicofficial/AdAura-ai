import asyncio
from uuid import UUID, uuid4

import pytest

from adaura.adapters.references import RETRIEVE_TASK
from adaura.workers.relay import OutboxRow, relay_once


class FakeOutbox:
    def __init__(self, *rows: OutboxRow) -> None:
        self.pending = list(rows)
        self.dispatched: list[UUID] = []
        self.failures: dict[UUID, str] = {}

    async def claim(self, limit: int) -> list[OutboxRow]:
        claimed, self.pending = self.pending[:limit], self.pending[limit:]
        return claimed

    async def mark_dispatched(self, ids: list[UUID]) -> int:
        self.dispatched.extend(ids)
        return len(ids)

    async def failed(self, row_id: UUID, reason: str, detail: str | None) -> bool:
        self.failures[row_id] = reason
        return reason == "unknown_task"


def row(task: str = RETRIEVE_TASK, pool: str = "batch") -> OutboxRow:
    return OutboxRow(uuid4(), f"op-{uuid4()}", pool, task, {"job_id": str(uuid4())})


def test_sent_rows_are_marked_dispatched_once() -> None:
    first, second = row(), row()
    outbox, sent = FakeOutbox(first, second), []

    async def send(item: OutboxRow) -> None:
        sent.append(item.id)

    assert asyncio.run(relay_once(outbox, send)) == 2
    assert sent == [first.id, second.id]
    assert outbox.dispatched == [first.id, second.id]
    assert asyncio.run(relay_once(outbox, send)) == 0


def test_a_failed_send_is_reported_for_backoff(caplog: pytest.LogCaptureFixture) -> None:
    good, bad = row(), row()
    outbox = FakeOutbox(good, bad)

    async def send(item: OutboxRow) -> None:
        if item.id == bad.id:
            raise ConnectionError("redis down")

    asyncio.run(relay_once(outbox, send))
    assert outbox.dispatched == [good.id]
    assert outbox.failures == {bad.id: "send_failed"}
    assert "work_lost" not in caplog.text  # it is sent again later


def test_unknown_tasks_or_wrong_pools_are_dead_lettered(
        caplog: pytest.LogCaptureFixture) -> None:
    unknown, misrouted = row(task="adaura.nope"), row(pool="interactive")
    outbox, sent = FakeOutbox(unknown, misrouted), []

    async def send(item: OutboxRow) -> None:
        sent.append(item.id)

    asyncio.run(relay_once(outbox, send))
    assert sent == [] and outbox.dispatched == []
    assert outbox.failures == {unknown.id: "unknown_task", misrouted.id: "unknown_task"}
    assert caplog.text.count("work_lost") == 2  # the owner is told: see monitoring.tf
