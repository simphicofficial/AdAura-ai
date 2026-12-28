"""Durable execution for queued tasks (FR-119 to FR-126).

``run_durable`` wraps every task body:

1. Claim the job with a fresh lease token. A finished job, or one whose live lease belongs to
   another attempt, is a duplicate delivery and does nothing.
2. Keep the lease alive with a heartbeat while the body runs. If the lease is lost, the body
   is cancelled so it cannot write on behalf of an attempt that no longer owns the job.
3. Classify failures. A transient or rate-limited failure with attempts left is queued again
   with backoff through the outbox; anything else, or the last attempt, fails the job, records
   a dead letter when retries ran out, and tells the person who started it.
4. After every commit, publish a best-effort wakeup so SSE listeners re-read Postgres.

The body receives a ``TaskContext`` and does its own domain writes. It ends the job in the
same transaction as those writes with ``ctx.succeed`` or ``ctx.fail``; a body that returns
without doing so is recorded as succeeded.
"""

import asyncio
import contextlib
import logging
import os
import socket
from collections.abc import AsyncIterator, Callable, Coroutine
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.events import Wakeups
from adaura.adapters.jobs import (
    DEFAULT_LEASE,
    Claim,
    dead_letter_job,
    extend_lease,
    finish_job,
    schedule_retry,
    start_job,
)
from adaura.adapters.notifications import notify_job_outcome
from adaura.adapters.tenancy import business_transaction
from adaura.domain.campaigns.jobs import (
    GAVE_UP_MESSAGE,
    FailureClass,
    JobFailure,
    JobStatus,
    RetryPolicy,
    next_delay,
    should_retry,
)
from adaura.workers.health import report_lost_work

log = logging.getLogger(__name__)
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}"
UNEXPECTED_MESSAGE = "Something went wrong. We will try again."


class LeaseLost(Exception):
    """The attempt no longer owns its job; stop without writing."""


@dataclass
class TaskContext:
    pool: AsyncConnectionPool
    business_id: UUID
    claim: Claim
    outcome: str | None = None

    @property
    def finished(self) -> bool:
        return self.outcome is not None

    @contextlib.asynccontextmanager
    async def transaction(self) -> AsyncIterator[AsyncConnection]:
        async with business_transaction(self.pool, self.business_id) as conn:
            yield conn

    async def succeed(self, conn: AsyncConnection, message: str | None = None) -> None:
        if not await finish_job(
            conn, self.claim.job_id, JobStatus.SUCCEEDED, message, token=self.claim.token
        ):
            raise LeaseLost(str(self.claim.job_id))
        await notify_job_outcome(conn, self.claim.job_id)
        self.outcome = "succeeded"

    async def fail(self, conn: AsyncConnection, message: str, code: str) -> None:
        if not await finish_job(
            conn,
            self.claim.job_id,
            JobStatus.FAILED,
            message,
            token=self.claim.token,
            error_code=code,
        ):
            raise LeaseLost(str(self.claim.job_id))
        await notify_job_outcome(conn, self.claim.job_id)
        self.outcome = "failed"


Body = Callable[[TaskContext], Coroutine[Any, Any, Any]]


async def _heartbeat(
    pool: AsyncConnectionPool,
    business_id: UUID,
    claim: Claim,
    lease: timedelta,
    lost: asyncio.Event,
) -> None:
    interval = lease.total_seconds() / 3
    while True:
        await asyncio.sleep(interval)
        try:
            async with business_transaction(pool, business_id) as conn:
                alive = await extend_lease(conn, claim, lease)
        except Exception as error:  # noqa: BLE001 -- a missed beat is retried next interval
            log.warning("heartbeat for job %s failed: %s", claim.job_id, type(error).__name__)
            continue
        if not alive:
            lost.set()
            return


async def run_durable(
    pool: AsyncConnectionPool,
    business_id: UUID,
    job_id: UUID,
    task_name: str,
    policy: RetryPolicy,
    body: Body,
    *,
    wakeups: Wakeups | None = None,
    lease: timedelta = DEFAULT_LEASE,
) -> str:
    """Run one delivery of a task. Returns a short outcome for logs and tests:
    'duplicate', 'succeeded', 'failed', 'retrying' or 'lease_lost'."""
    async with business_transaction(pool, business_id) as conn:
        claim = await start_job(conn, job_id, WORKER_ID, lease)
    if claim is None:
        return "duplicate"
    await _wake(wakeups, business_id)

    ctx = TaskContext(pool, business_id, claim)
    lost = asyncio.Event()
    beat = asyncio.create_task(_heartbeat(pool, business_id, claim, lease, lost))
    work: asyncio.Task[Any] = asyncio.create_task(body(ctx))
    watcher = asyncio.create_task(lost.wait())
    try:
        done, _ = await asyncio.wait({work, watcher}, return_when=asyncio.FIRST_COMPLETED)
        if work not in done:
            work.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await work
            log.warning("job %s lost its lease; attempt %s stopped", job_id, claim.attempt)
            return "lease_lost"
        error = work.exception()
    finally:
        beat.cancel()
        watcher.cancel()

    try:
        if ctx.outcome is not None:
            if error is not None:
                log.warning("job %s raised after it finished: %s", job_id, type(error).__name__)
            return ctx.outcome
        if error is None:
            async with business_transaction(pool, business_id) as conn:
                await ctx.succeed(conn)
            return "succeeded"
        return await _handle_failure(pool, ctx, task_name, policy, error)
    except LeaseLost:
        return "lease_lost"
    finally:
        await _wake(wakeups, business_id)


async def _handle_failure(
    pool: AsyncConnectionPool,
    ctx: TaskContext,
    task_name: str,
    policy: RetryPolicy,
    error: BaseException,
) -> str:
    if isinstance(error, LeaseLost):
        return "lease_lost"
    if isinstance(error, JobFailure):
        failure, code, message, retry_after = (
            error.failure, error.code, error.user_message, error.retry_after,
        )
    else:
        log.error("job %s attempt %s raised %s", ctx.claim.job_id, ctx.claim.attempt,
                  type(error).__name__, exc_info=error)
        failure, code, message, retry_after = (
            FailureClass.TRANSIENT, "unexpected_error", UNEXPECTED_MESSAGE, None,
        )
    attempt = ctx.claim.attempt
    async with business_transaction(pool, ctx.business_id) as conn:
        if should_retry(policy, failure, attempt):
            delay = next_delay(policy, attempt, retry_after)
            if not await schedule_retry(conn, ctx.claim, delay, code, message):
                raise LeaseLost(str(ctx.claim.job_id))
            return "retrying"
        exhausted = failure in (FailureClass.TRANSIENT, FailureClass.RATE_LIMITED)
        final_message = GAVE_UP_MESSAGE if exhausted and code == "unexpected_error" else message
        await ctx.fail(conn, final_message, code)
        if exhausted:
            await dead_letter_job(conn, ctx.claim.job_id, "attempts_exhausted", code)
    if exhausted:
        report_lost_work(code, task_name, ctx.claim.job_id)
    return "failed"


async def _wake(wakeups: Wakeups | None, business_id: UUID) -> None:
    if wakeups is not None:
        await wakeups.publish(business_id)
