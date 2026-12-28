"""The scheduler process (D12): one active instance, chosen by a Postgres lease, runs the outbox
relay and periodic maintenance. A second instance waits as a standby and takes over when the
first one's lease expires.

Ticks run in-process and are safe to repeat: each one only moves work toward a correct state.

- relay            every pass         outbox -> Taskiq pools
- reconcile_jobs   every minute       requeue or fail jobs whose attempt died or message was lost
- purge_keys       every hour         drop expired idempotency keys
- occasion_alerts  every hour         14-day occasion alerts on each business's local date
- occasion_emails  every hour         write occasion emails where it is morning (D56)
- queue_emails     every minute       hand waiting emails to the batch pool
- reconcile_reviews every minute      end reviews whose job died; queue missing reviews and
                                      failed ones whose retry time has passed
- reconcile_holds  every 5 minutes    release credit holds and fail generations whose job died
- sweep_uploads    every 15 minutes   delete abandoned and rejected uploads (needs storage)
- purge_models     every day          delete the files of long-archived models (needs storage)
- heartbeat        every minute       log queue depths per pool and the lease holder (health.py)

The ticks run beside the relay, never in front of it: one round of ticks may take minutes, and
new work and the lease renewal must not wait for it (D54). What must stay true:

- The relay loop starts each round of ticks. If the relay hangs, no round starts and the
  heartbeat stops, so the "scheduler down" alert still covers both.
- One round at a time, one tick after another, and a tick uses one connection at a time. The
  relay and the lease share the second one of ``scheduler_pool_size``.
- A round ends when the lease is lost, because the next leader runs the ticks. An interrupted
  tick is due again at once.

Later milestones add their own ticks (insights, digests, publish reconcile).

Run: python -m adaura.workers.scheduler
"""

import asyncio
import logging
import os
import signal
import socket
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from types import FrameType
from uuid import UUID, uuid4

from psycopg_pool import AsyncConnectionPool
from redis.asyncio import Redis

from adaura.adapters.billing_events import PostgresBillingEvents
from adaura.adapters.email_deliveries import queue_due
from adaura.adapters.generations import purge_history
from adaura.adapters.jobs import requeue_stalled
from adaura.adapters.notifications import notify_job_outcome
from adaura.adapters.paddle import PaddleBilling, PaddleHttp
from adaura.adapters.postgres import database_pool
from adaura.adapters.storage import ObjectStore, make_storage
from adaura.adapters.tenancy import business_transaction
from adaura.workers import billing
from adaura.workers.assets import sweep_uploads
from adaura.workers.creative import purge_archived_models, reconcile_reservations
from adaura.workers.health import heartbeat, report_lost_work
from adaura.workers.occasion_emails import Site, scan_occasion_emails
from adaura.workers.occasions import scan_occasion_alerts
from adaura.workers.relay import BATCH_SIZE, PostgresOutbox, relay_once, taskiq_sender
from adaura.workers.review import reconcile_reviews
from adaura.workers.startup import start_brokers

log = logging.getLogger("adaura.scheduler")
HOLDER = f"{socket.gethostname()}:{os.getpid()}:{uuid4().hex[:8]}"
LEASE_NAME = "scheduler"
LEASE_TTL = timedelta(seconds=30)
IDLE_SECONDS = 1.0
# How long a stopping scheduler lets a running tick finish; the deployment allows 20 s in all.
TICK_GRACE_SECONDS = 5.0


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


async def recover_job(pool: AsyncConnectionPool, business_id: UUID, job_id: UUID,
                      generation: str) -> str:
    """Queue one stalled job again. When no attempt is left, the member is told that it failed
    and the owner is alerted, as after a last attempt that ended by itself."""
    async with business_transaction(pool, business_id) as conn:
        result = await requeue_stalled(conn, job_id, generation)
        if result == "failed":
            await notify_job_outcome(conn, job_id)
    if result == "failed":
        report_lost_work("worker_stopped", "job", job_id)
    return result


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
            result = await recover_job(pool, business_id, job_id, generation)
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


def default_ticks(storage: ObjectStore | None = None,
                  paddle: PaddleBilling | None = None,
                  site: Site | None = None) -> list[Periodic]:
    """``storage`` adds the upload sweep and the model purge; without it there is nothing
    they could delete. ``paddle`` adds the daily subscription readback (D52).
    ``site`` adds emails; without it none is written, so nothing piles up while email is off."""
    ticks = [
        Periodic("reconcile_jobs", 60.0, reconcile_jobs),
        Periodic("reconcile_reviews", 60.0, reconcile_reviews),
        Periodic("reconcile_holds", 300.0, reconcile_reservations),
        Periodic("purge_keys", 3600.0, purge_idempotency_keys),
        Periodic("occasion_alerts", 3600.0, scan_occasion_alerts),
        Periodic("purge_history", 86_400.0, purge_history),
    ]
    async def paddle_sweep(pool: AsyncConnectionPool) -> object:
        return await billing.sweep(PostgresBillingEvents(pool))

    ticks.append(Periodic("paddle_inbox_sweep", 300.0, paddle_sweep))
    if paddle is not None:
        async def paddle_reconcile(pool: AsyncConnectionPool) -> object:
            return await billing.reconcile(PostgresBillingEvents(pool), paddle)

        ticks.append(Periodic("reconcile_subscriptions", 86_400.0, paddle_reconcile))
    if site is not None:
        async def write_occasions(pool: AsyncConnectionPool) -> object:
            return await scan_occasion_emails(pool, site)

        async def queue_emails(pool: AsyncConnectionPool) -> object:
            return await queue_due(pool, datetime.now(UTC))

        ticks.append(Periodic("occasion_emails", 3600.0, write_occasions))
        ticks.append(Periodic("queue_emails", 60.0, queue_emails))
    if storage is not None:
        async def sweep(pool: AsyncConnectionPool) -> object:
            return await sweep_uploads(pool, storage)

        async def purge(pool: AsyncConnectionPool) -> object:
            return await purge_archived_models(pool, storage)

        ticks.append(Periodic("sweep_uploads", 900.0, sweep))
        ticks.append(Periodic("purge_models", 86_400.0, purge))
    return ticks


# Several times within the 15 minutes the ``queue-not-draining`` alert looks at.
FAILED_TICK_RETRY_SECONDS = 180.0


async def run_due(pool: AsyncConnectionPool, ticks: list[Periodic], now: float) -> list[str]:
    ran: list[str] = []
    for tick in ticks:
        if now < tick.due:
            continue
        tick.due = now + tick.every
        try:
            await tick.run(pool)
            ran.append(tick.name)
        except asyncio.CancelledError:
            tick.due = now  # not finished: a daily tick must not wait another day
            raise
        except Exception as error:  # noqa: BLE001 -- one failing tick must not stop the others
            # A short outage must not cost a daily tick its day.
            tick.due = now + min(tick.every, FAILED_TICK_RETRY_SECONDS)
            log.warning("tick_failed name=%s error=%s", tick.name, type(error).__name__)
    return ran


async def lead(stopped: asyncio.Event, acquire: Callable[[], Awaitable[bool]],
               deliver: Callable[[], Awaitable[int]],
               tick: Callable[[float], Awaitable[object]]) -> bool:
    """Hold the lease and deliver new work until stopped, with the ticks running beside it.
    Returns whether this instance still held the lease at the end."""
    leader = False
    renew_at = 0.0
    round_: asyncio.Future[object] | None = None
    try:
        while not stopped.is_set():
            now = time.monotonic()
            if now >= renew_at:
                try:
                    held = await acquire()
                except Exception as error:  # noqa: BLE001
                    log.warning("lease check failed: %s", type(error).__name__)
                    held = False
                if held != leader:
                    log.info("scheduler %s %s the lease", HOLDER, "holds" if held else "lost")
                leader = held
                renew_at = now + LEASE_TTL.total_seconds() / 3
            claimed = 0
            if leader:
                try:
                    claimed = await deliver()
                except Exception:
                    log.exception("relay pass failed")
                if round_ is None or round_.done():
                    round_ = asyncio.ensure_future(tick(now))
            elif round_ is not None:
                await _end(round_, 0)
                round_ = None
            if claimed < BATCH_SIZE:
                try:
                    await asyncio.wait_for(stopped.wait(), IDLE_SECONDS)
                except TimeoutError:
                    pass
    finally:
        if round_ is not None:
            await _end(round_, TICK_GRACE_SECONDS)
    return leader


async def _end(round_: asyncio.Future[object], grace: float) -> None:
    """Let a round of ticks finish within ``grace`` seconds, then cancel it. Every tick is safe
    to repeat, so an interrupted one loses nothing."""
    _, unfinished = await asyncio.wait({round_}, timeout=grace)
    if unfinished:
        round_.cancel()
        await asyncio.wait({round_})


async def serve(stopped: asyncio.Event) -> None:
    from adaura.settings import WorkerSettings
    from adaura.workers.brokers import brokers

    settings = WorkerSettings()
    if settings.worker_database_url is None:
        raise SystemExit("The scheduler needs ADAURA_WORKER_DATABASE_URL.")
    key = settings.supabase_secret_key
    storage = make_storage(settings.supabase_url, key.get_secret_value() if key else None,
                           settings.storage_bucket)
    paddle_key = settings.paddle_api_key
    paddle = PaddleHttp(paddle_key.get_secret_value()) if paddle_key else None
    site = (Site(settings.web_url, settings.email_postal_address)
            if settings.email_provider != "off" and settings.web_url else None)
    ticks = default_ticks(storage, paddle, site)
    async with database_pool(settings.worker_database_url.get_secret_value(),
                             settings.scheduler_pool_size) as pool:
        await start_brokers(brokers.values())
        any_broker = next(iter(brokers.values()))
        redis = Redis(connection_pool=any_broker.connection_pool)
        ticks.append(Periodic("heartbeat", 60.0,
                              heartbeat(redis, settings.queue_prefix, list(brokers), HOLDER)))
        outbox, send = PostgresOutbox(pool), taskiq_sender(brokers)
        leader = False
        try:
            leader = await lead(stopped, lambda: acquire_lease(pool, HOLDER, LEASE_TTL),
                                lambda: relay_once(outbox, send),
                                lambda now: run_due(pool, ticks, now))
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
