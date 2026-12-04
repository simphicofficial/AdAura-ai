"""Outbox relay: send committed work intent to its Taskiq pool (FR-119 to FR-121).

Rows are claimed with a lease through ``adaura.claim_outbox`` (skip locked), so several relays
can run. A row is marked dispatched only after Redis accepted the message; a failed send stays
claimed until its lease expires and is retried. Consumers deduplicate by job, so a message
sent twice after a crash between send and mark has no second effect.

Run: python -m adaura.workers.relay
"""

import asyncio
import logging
import signal
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from types import FrameType
from typing import Any, Protocol
from uuid import UUID

from psycopg_pool import AsyncConnectionPool
from taskiq import AsyncBroker
from taskiq.kicker import AsyncKicker

from adaura.adapters.postgres import database_pool
from adaura.adapters.references import RETRIEVE_TASK

log = logging.getLogger("adaura.relay")

# Task names the relay may send, and the pool each belongs to. Anything else stays in the
# outbox and is logged: a typo must not reach a consumer that would ignore it.
ROUTES: dict[str, str] = {RETRIEVE_TASK: "batch"}
BATCH_SIZE = 50
IDLE_SECONDS = 1.0


@dataclass(frozen=True)
class OutboxRow:
    id: UUID
    operation_key: str
    pool: str
    task_name: str
    payload: dict[str, Any]


class Outbox(Protocol):
    async def claim(self, limit: int) -> list[OutboxRow]: ...

    async def mark_dispatched(self, ids: list[UUID]) -> int: ...


Send = Callable[[OutboxRow], Awaitable[None]]


class PostgresOutbox:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def claim(self, limit: int) -> list[OutboxRow]:
        async with self._pool.connection() as conn, conn.transaction():
            cursor = await conn.execute(
                "select id, operation_key, pool::text, task_name, payload"
                " from adaura.claim_outbox(%s)",
                (limit,),
            )
            rows = await cursor.fetchall()
        return [OutboxRow(r[0], r[1], r[2], r[3], dict(r[4])) for r in rows]

    async def mark_dispatched(self, ids: list[UUID]) -> int:
        async with self._pool.connection() as conn, conn.transaction():
            cursor = await conn.execute("select adaura.mark_outbox_dispatched(%s)", (ids,))
            row = await cursor.fetchone()
        return int(row[0]) if row else 0


def taskiq_sender(brokers: Mapping[str, AsyncBroker]) -> Send:
    async def send(row: OutboxRow) -> None:
        kicker: AsyncKicker[Any, Any] = AsyncKicker(
            task_name=row.task_name,
            broker=brokers[row.pool],
            labels={"operation_key": row.operation_key},
        )
        await kicker.kiq(**row.payload)

    return send


async def relay_once(outbox: Outbox, send: Send, limit: int = BATCH_SIZE) -> int:
    """Send one batch. Returns how many rows were claimed."""
    rows = await outbox.claim(limit)
    sent: list[UUID] = []
    for row in rows:
        if ROUTES.get(row.task_name) != row.pool:
            log.error("outbox %s has unknown task %s on %s", row.id, row.task_name, row.pool)
            continue
        try:
            await send(row)
        except Exception:
            log.exception("outbox %s not sent; it will be retried after its lease", row.id)
            continue
        sent.append(row.id)
    if sent:
        await outbox.mark_dispatched(sent)
    return len(rows)


async def serve(stopped: asyncio.Event) -> None:
    from adaura.settings import WorkerSettings
    from adaura.workers.brokers import brokers

    settings = WorkerSettings()
    if settings.worker_database_url is None:
        raise SystemExit("The relay needs ADAURA_WORKER_DATABASE_URL.")
    async with database_pool(settings.worker_database_url.get_secret_value()) as pool:
        for broker in brokers.values():
            await broker.startup()
        try:
            outbox, send = PostgresOutbox(pool), taskiq_sender(brokers)
            while not stopped.is_set():
                try:
                    claimed = await relay_once(outbox, send)
                except Exception:
                    log.exception("relay pass failed")
                    claimed = 0
                if claimed < BATCH_SIZE:
                    try:
                        await asyncio.wait_for(stopped.wait(), IDLE_SECONDS)
                    except TimeoutError:
                        pass
        finally:
            for broker in brokers.values():
                await broker.shutdown()


def main() -> None:
    logging.basicConfig(level=logging.INFO)

    async def run() -> None:
        stopped = asyncio.Event()

        def request_shutdown(signum: int, frame: FrameType | None) -> None:
            stopped.set()

        signal.signal(signal.SIGINT, request_shutdown)
        signal.signal(signal.SIGTERM, request_shutdown)
        await serve(stopped)

    with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
        runner.run(run())


if __name__ == "__main__":
    main()
