"""A set worker for the kill test in ``test_generation_cloud``: a real operating-system process
that runs one delivery of a set as ``adaura_worker`` and stops answering inside the model call
of some slots. The test kills it there.

    python -m tests.integration.stuck_set_worker <business> <job> <set> <slot,slot>

It prints ``stuck`` once for each model call that hangs. It is never imported by a test.
"""

import asyncio
import sys
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.copy import FixtureCopyWriter
from adaura.adapters.ai.image import FixtureImageModel, ImageRequest, ImageResult
from adaura.adapters.ai_usage import PostgresUsageMeter
from adaura.adapters.checkpointer import checkpoint_pool, postgres_checkpointer
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.storage import make_storage
from adaura.domain.billing.spend_guard import Caps
from adaura.domain.creative.generation import seed_of
from adaura.settings import WorkerSettings
from adaura.workers.backups import Lineup
from adaura.workers.creative_calls import Calls
from adaura.workers.generation import GenerationRuntime

OPEN = Caps(calls_per_business=100_000, usd_micros_per_business=10**12,
            usd_micros_global=10**12)


class Stuck(FixtureImageModel):
    """The provider never answers for some slots of one job."""

    def __init__(self, job_id: UUID, slots: tuple[int, ...]) -> None:
        super().__init__()
        self.seeds = {seed_of(job_id, slot, attempt) for slot in slots for attempt in (1, 2)}

    async def generate(self, request: ImageRequest) -> ImageResult:
        if request.seed in self.seeds:
            print("stuck", flush=True)
            await asyncio.Event().wait()
        return await super().generate(request)


async def main(business: UUID, job: UUID, set_id: UUID, slots: tuple[int, ...]) -> None:
    settings = WorkerSettings()
    url, key = settings.worker_database_url, settings.supabase_secret_key
    assert url is not None and key is not None
    storage = make_storage(settings.supabase_url, key.get_secret_value(),
                           settings.storage_bucket)
    assert storage is not None
    checkpoints = checkpoint_pool(url.get_secret_value())
    async with AsyncConnectionPool(url.get_secret_value(), min_size=1, max_size=4, open=False,
                                   timeout=30) as worker:
        await checkpoints.open()
        # Every slot starts at once, so the slots that answer finish beside the stuck ones,
        # and a stuck call outlives the test.
        calls = Calls(worker, storage, ImageChecker(1), OPEN, PostgresUsageMeter(worker),
                      call_timeout=900.0)
        runtime = GenerationRuntime(
            calls, Lineup(Stuck(job, slots)), Lineup(FixtureCopyWriter()),
            postgres_checkpointer(checkpoints),
            slot_concurrency=5, attempt_timeout=900.0)
        print(await runtime.generate_set(business, job, set_id), flush=True)


if __name__ == "__main__":
    asyncio.run(
        main(UUID(sys.argv[1]), UUID(sys.argv[2]), UUID(sys.argv[3]),
             tuple(int(slot) for slot in sys.argv[4].split(","))),
        loop_factory=asyncio.SelectorEventLoop)
