"""The durable runtime with its database calls replaced by an in-memory job."""

import asyncio
import contextlib
from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest

from adaura.adapters.jobs import Claim
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, JobStatus, RetryPolicy
from adaura.workers import runtime
from adaura.workers.runtime import TaskContext, run_durable

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"

BUSINESS = uuid4()
POLICY = RetryPolicy(max_attempts=3, base=timedelta(seconds=1), cap=timedelta(seconds=10))


class FakeJob:
    def __init__(self, attempt: int = 1, claimable: bool = True) -> None:
        self.job_id = uuid4()
        self.attempt = attempt
        self.claimable = claimable
        self.status: JobStatus | None = None
        self.error_code: str | None = None
        self.retries: list[tuple[timedelta, str]] = []
        self.dead_letters: list[str] = []
        self.notified = 0
        self.lease_alive = True


@pytest.fixture
def job(monkeypatch: pytest.MonkeyPatch) -> FakeJob:
    state = FakeJob()

    @contextlib.asynccontextmanager
    async def transaction(pool: Any, business_id: UUID) -> AsyncIterator[object]:
        assert business_id == BUSINESS
        yield object()

    async def start_job(conn: Any, job_id: UUID, worker: str, lease: timedelta) -> Claim | None:
        if not state.claimable:
            return None
        state.claimable = False
        return Claim(job_id, uuid4(), state.attempt, POLICY.max_attempts, "test", "op")

    async def finish_job(conn: Any, job_id: UUID, status: JobStatus, message: str | None,
                         *, token: UUID | None = None, error_code: str | None = None) -> bool:
        if not state.lease_alive or state.status is not None:
            return False
        state.status, state.error_code = status, error_code
        return True

    async def schedule_retry(conn: Any, claim: Claim, delay: timedelta, code: str,
                             message: str) -> bool:
        state.retries.append((delay, code))
        return state.lease_alive

    async def dead_letter_job(conn: Any, job_id: UUID, reason: str,
                              detail: str | None) -> None:
        state.dead_letters.append(reason)

    async def notify(conn: Any, job_id: UUID) -> None:
        state.notified += 1

    async def extend_lease(conn: Any, claim: Claim, lease: timedelta) -> bool:
        return state.lease_alive

    monkeypatch.setattr(runtime, "business_transaction", transaction)
    monkeypatch.setattr(runtime, "start_job", start_job)
    monkeypatch.setattr(runtime, "finish_job", finish_job)
    monkeypatch.setattr(runtime, "schedule_retry", schedule_retry)
    monkeypatch.setattr(runtime, "dead_letter_job", dead_letter_job)
    monkeypatch.setattr(runtime, "notify_job_outcome", notify)
    monkeypatch.setattr(runtime, "extend_lease", extend_lease)
    return state


async def run(job: FakeJob, body: Any, lease: timedelta = timedelta(minutes=5)) -> str:
    return await run_durable(None, BUSINESS, job.job_id, "test.task", POLICY, body,  # type: ignore[arg-type]
                             lease=lease)


async def test_a_body_that_returns_succeeds_and_notifies(job: FakeJob) -> None:
    async def body(ctx: TaskContext) -> None:
        return None

    assert await run(job, body) == "succeeded"
    assert job.status is JobStatus.SUCCEEDED and job.notified == 1


async def test_a_duplicate_delivery_does_nothing(job: FakeJob) -> None:
    job.claimable = False
    called = False

    async def body(ctx: TaskContext) -> None:
        nonlocal called
        called = True

    assert await run(job, body) == "duplicate"
    assert not called and job.status is None


async def test_the_body_can_fail_the_job_in_its_own_transaction(job: FakeJob) -> None:
    async def body(ctx: TaskContext) -> None:
        async with ctx.transaction() as conn:
            await ctx.fail(conn, "Not readable.", "blocked")

    assert await run(job, body) == "failed"
    assert job.error_code == "blocked" and not job.retries and not job.dead_letters


async def test_a_transient_failure_with_attempts_left_is_retried(job: FakeJob) -> None:
    async def body(ctx: TaskContext) -> None:
        raise JobFailure(FailureClass.TRANSIENT, "provider_timeout", "Try again.")

    assert await run(job, body) == "retrying"
    assert job.status is None and job.retries[0][1] == "provider_timeout"


async def test_an_unexpected_error_is_treated_as_transient(job: FakeJob) -> None:
    async def body(ctx: TaskContext) -> None:
        raise RuntimeError("boom")

    assert await run(job, body) == "retrying"
    assert job.retries[0][1] == "unexpected_error"


async def test_rate_limits_honour_retry_after(job: FakeJob) -> None:
    async def body(ctx: TaskContext) -> None:
        raise JobFailure(FailureClass.RATE_LIMITED, "rate_limited", "Busy.",
                         retry_after=timedelta(seconds=7))

    assert await run(job, body) == "retrying"
    assert job.retries[0][0] >= timedelta(seconds=7)


async def test_the_last_attempt_fails_and_writes_a_dead_letter(
        job: FakeJob, caplog: pytest.LogCaptureFixture) -> None:
    job.attempt = POLICY.max_attempts

    async def body(ctx: TaskContext) -> None:
        raise RuntimeError("boom")

    assert await run(job, body) == "failed"
    assert job.status is JobStatus.FAILED and job.dead_letters == ["attempts_exhausted"]
    assert "work_lost" in caplog.text and "test.task" in caplog.text


async def test_invalid_input_is_final_without_a_dead_letter(
        job: FakeJob, caplog: pytest.LogCaptureFixture) -> None:
    async def body(ctx: TaskContext) -> None:
        raise JobFailure(FailureClass.INVALID_INPUT, "bad_brief", "Fix the brief.")

    assert await run(job, body) == "failed"
    assert job.error_code == "bad_brief" and not job.retries and not job.dead_letters
    assert "work_lost" not in caplog.text  # the member can fix it; nothing is broken


async def test_a_lost_lease_cancels_the_body(job: FakeJob) -> None:
    cancelled = asyncio.Event()

    async def body(ctx: TaskContext) -> None:
        job.lease_alive = False
        try:
            await asyncio.sleep(10)
        except asyncio.CancelledError:
            cancelled.set()
            raise

    assert await run(job, body, lease=timedelta(milliseconds=30)) == "lease_lost"
    assert cancelled.is_set() and job.status is None


async def test_finishing_after_the_lease_moved_writes_nothing(job: FakeJob) -> None:
    async def body(ctx: TaskContext) -> None:
        job.lease_alive = False

    assert await run(job, body) == "lease_lost"
    assert job.status is None
