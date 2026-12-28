"""Real worker processes for the tests that go through the queue, on a queue of their own."""

import asyncio
import os
import subprocess
import sys
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID, uuid4

from redis import Redis

from adaura.adapters.jobs import Job, PostgresJobStore
from adaura.adapters.tenancy import Member
from adaura.domain.ai_models import FIXTURE, AiJob
from adaura.domain.campaigns.jobs import JobStatus
from adaura.settings import WorkerSettings

# Fixture answers, whatever models ``api/.env`` names.
FIXTURE_AI = {"ADAURA_AI_PROVIDER": FIXTURE.provider,
              **{f"ADAURA_{job.setting.upper()}": FIXTURE.provider for job in AiJob}}


@dataclass
class Queue:
    """What the processes of one test share."""

    env: dict[str, str]
    processes: list[subprocess.Popen[str]] = field(default_factory=list)

    def start(self, *module: str, **options: Any) -> subprocess.Popen[str]:
        process = subprocess.Popen([sys.executable, "-m", *module], env=self.env, text=True,
                                   **options)
        self.processes.append(process)
        return process

    def start_workers(self, *pools: str) -> None:
        """One worker for each pool, and the scheduler that hands them their work."""
        for pool in pools:
            self.start("adaura.workers.run", pool)
        self.start("adaura.workers.scheduler")


@contextmanager
def own_queue(settings: Mapping[str, str] = FIXTURE_AI) -> Iterator[Queue]:
    """A queue nobody else reads. Afterwards its processes are stopped and its keys deleted."""
    prefix = f"adaura-test-{uuid4()}"
    queue = Queue({**os.environ, "ADAURA_QUEUE_PREFIX": prefix, **settings})
    try:
        yield queue
    finally:
        for process in queue.processes:
            process.terminate()
        for process in queue.processes:
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
        with Redis.from_url(WorkerSettings().redis_url.get_secret_value()) as redis:
            for key in redis.scan_iter(f"{prefix}:*"):
                redis.delete(key)


async def ended(jobs: PostgresJobStore, member: Member, job_id: UUID, seconds: int) -> Job:
    """The job once a worker has finished it, well or not."""
    deadline = time.monotonic() + seconds
    while True:
        job = await jobs.get(member, job_id)
        assert job is not None
        if job.status in (JobStatus.SUCCEEDED, JobStatus.FAILED):
            return job
        assert time.monotonic() < deadline, job
        await asyncio.sleep(1)


async def succeeded(jobs: PostgresJobStore, member: Member, job_id: UUID, seconds: int) -> Job:
    job = await ended(jobs, member, job_id, seconds)
    assert job.status is JobStatus.SUCCEEDED, job
    return job
