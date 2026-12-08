"""The scheduler process (D12): one active instance, chosen by a Postgres lease, runs the outbox
relay and periodic maintenance. A second instance waits as a standby and takes over when the
first one's lease expires.

Ticks run in-process and are safe to repeat: each one only moves work toward a correct state.

- relay            every pass         outbox -> Taskiq pools
- reconcile_jobs   every minute       requeue or fail jobs whose attempt died or message was lost
- purge_keys       every hour         drop expired idempotency keys
- occasion_alerts  every hour         14-day occasion alerts on each business's local date
- reconcile_reviews every minute      end reviews whose job died; queue missing reviews and
                                      failed ones whose retry time has passed
- reconcile_holds  every 5 minutes    release credit holds and fail generations whose job died
- sweep_uploads    every 15 minutes   delete abandoned and rejected uploads (needs storage)
- purge_models     every day          delete the files of long-archived models (needs storage)

Later milestones add their own ticks (insights, digests, publish reconcile).

Run: python -m adaura.workers.scheduler
"""

import asyncio
import logging
import os
import signal
import socket
import time
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field
from datetime import timedelta
from types import FrameType
from typing import Protocol
from uuid import UUID, uuid4

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.generations import purge_history
from adaura.adapters.jobs import requeue_stalled
from adaura.adapters.postgres import database_pool
from adaura.adapters.storage import ObjectStore, make_storage
from adaura.adapters.tenancy import business_transaction
from adaura.workers.assets import sweep_uploads
from adaura.workers.creative import purge_archived_models, reconcile_reservations
from adaura.workers.occasions import scan_occasion_alerts
from adaura.workers.relay import BATCH_SIZE, PostgresOutbox, relay_once, taskiq_sender
from adaura.workers.review import reconcile_reviews

log = logging.getLogger("adaura.scheduler")
HOLDER = f"{socket.gethostname()}:{os.getpid()}:{uuid4().hex[:8]}"
LEASE_NAME = "scheduler"
LEASE_TTL = timedelta(seconds=30)
IDLE_SECONDS = 1.0


async def acquire_lease(pool: AsyncConnectionPool, holder: str, ttl: timedelta) -> bool:
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute(
            "select adaura.acquire_lease(%s, %s, %s)", (LEASE_NAME, holder, ttl)
        )
        row = await cursor.fetchone()
    return bool(row and row[0])


async def release_lease(pool: AsyncConnectionPool, holder: str) -> None:
    async with pool.connection() as conn, conn.transaction():
        await conn.execute("select adaura.release_lease(%s, %s)", (LEASE_NAME, holder))


async def reconcile_jobs(pool: AsyncConnectionPool, limit: int = 100) -> dict[str, int]:
    """Requeue or fail stalled jobs. Each job is handled in its own business context."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute("select business_id, job_id from adaura.stalled_jobs(%s)",
                                    (limit,))
        stalled: list[tuple[UUID, UUID]] = [(r[0], r[1]) for r in await cursor.fetchall()]
    generation = uuid4().hex[:12]
    counts: dict[str, int] = {}
    for business_id, job_id in stalled:
        try:
            async with business_transaction(pool, business_id) as conn:
                result = await requeue_stalled(conn, job_id, generation)
        except Exception as error:  # noqa: BLE001 -- one bad job must not stop the sweep
            log.warning("reconcile of job %s failed: %s", job_id, type(error).__name__)
            result = "error"
        counts[result] = counts.get(result, 0) + 1
    if stalled:
        log.info("reconciled stalled jobs: %s", counts)
    return counts


async def purge_idempotency_keys(pool: AsyncConnectionPool) -> int:
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute("select adaura.purge_idempotency_keys()")
        row = await cursor.fetchone()
    return int(row[0]) if row else 0


Tick = Callable[[AsyncConnectionPool], Awaitable[object]]


@dataclass
class Periodic:
    name: str
    every: float
    run: Tick
    due: float = field(default=0.0)


def default_ticks(storage: ObjectStore | None = None) -> list[Periodic]:
    """``storage`` adds the upload sweep and the model purge; without it there is nothing
    they could delete."""
    ticks = [
        Periodic("reconcile_jobs", 60.0, reconcile_jobs),
        Periodic("reconcile_reviews", 60.0, reconcile_reviews),
        Periodic("reconcile_holds", 300.0, reconcile_reservations),
        Periodic("purge_keys", 3600.0, purge_idempotency_keys),
        Periodic("occasion_alerts", 3600.0, scan_occasion_alerts),
        Periodic("purge_history", 86_400.0, purge_history),
    ]
    if storage is not None:
        async def sweep(pool: AsyncConnectionPool) -> object:
            return await sweep_uploads(pool, storage)

        async def purge(pool: AsyncConnectionPool) -> object:
            return await purge_archived_models(pool, storage)

        ticks.append(Periodic("sweep_uploads", 900.0, sweep))
        ticks.append(Periodic("purge_models", 86_400.0, purge))
    return ticks


async def run_due(pool: AsyncConnectionPool, ticks: list[Periodic], now: float) -> list[str]:
    ran: list[str] = []
    for tick in ticks:
        if now < tick.due:
            continue
        tick.due = now + tick.every
        try:
            await tick.run(pool)
            ran.append(tick.name)
        except Exception as error:  # noqa: BLE001 -- the next interval retries
            log.warning("tick %s failed: %s", tick.name, type(error).__name__)
    return ran


class Startable(Protocol):
    async def startup(self) -> None: ...


# How often a broker's start is tried before the process gives up, and the longest wait
# between two tries. One slow Redis connection at start must not stop the relay and every
# sweep with it; a Redis that stays away still ends the process, for its supervisor to see.
STARTUP_ATTEMPTS = 5
STARTUP_WAIT = 8.0


async def start_brokers(brokers: Iterable[Startable], attempts: int = STARTUP_ATTEMPTS,
                        pause: Callable[[float], Awaitable[None]] = asyncio.sleep) -> None:
    """Start every broker, trying each again after 1, 2, 4 and 8 seconds."""
    for broker in brokers:
        for attempt in range(1, attempts + 1):
            try:
                await broker.startup()
                break
            except Exception as error:  # noqa: BLE001 -- any connection failure is tried again
                if attempt == attempts:
                    raise
                log.warning("broker start failed (attempt %s of %s): %s", attempt, attempts,
                            type(error).__name__)
                await pause(min(2.0 ** (attempt - 1), STARTUP_WAIT))


async def serve(stopped: asyncio.Event) -> None:
    from adaura.settings import WorkerSettings
    from adaura.workers.brokers import brokers

    settings = WorkerSettings()
    if settings.worker_database_url is None:
        raise SystemExit("The scheduler needs ADAURA_WORKER_DATABASE_URL.")
    key = settings.supabase_secret_key
    storage = make_storage(settings.supabase_url, key.get_secret_value() if key else None,
                           settings.storage_bucket)
    ticks = default_ticks(storage)
    async with database_pool(settings.worker_database_url.get_secret_value(),
                             settings.scheduler_pool_size) as pool:
        await start_brokers(brokers.values())
        outbox, send = PostgresOutbox(pool), taskiq_sender(brokers)
        leader = False
        renew_at = 0.0
        try:
            while not stopped.is_set():
                now = time.monotonic()
                if now >= renew_at:
                    try:
                        held = await acquire_lease(pool, HOLDER, LEASE_TTL)
                    except Exception as error:  # noqa: BLE001
                        log.warning("lease check failed: %s", type(error).__name__)
                        held = False
                    if held != leader:
                        log.info("scheduler %s %s the lease", HOLDER,
                                 "holds" if held else "lost")
                    leader = held
                    renew_at = now + LEASE_TTL.total_seconds() / 3
                claimed = 0
                if leader:
                    try:
                        claimed = await relay_once(outbox, send)
                    except Exception:
                        log.exception("relay pass failed")
                    await run_due(pool, ticks, now)
                if claimed < BATCH_SIZE:
                    try:
                        await asyncio.wait_for(stopped.wait(), IDLE_SECONDS)
                    except TimeoutError:
                        pass
        finally:
            if leader:
                try:
                    await release_lease(pool, HOLDER)
                except Exception:  # noqa: BLE001
                    log.warning("lease not released; it will expire")
            for broker in brokers.values():
                await broker.shutdown()
            if storage is not None:
                await storage.aclose()


def main() -> None:
    from adaura.adapters.logging import configure_logging

    configure_logging("adaura-scheduler")
    from adaura.adapters.telemetry import configure_telemetry
    from adaura.settings import WorkerSettings

    configure_telemetry("adaura-scheduler", WorkerSettings().telemetry)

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
