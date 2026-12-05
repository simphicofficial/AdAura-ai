"""Tasks on the batch pool. Imported by ``adaura.workers.run batch`` before it listens."""

from uuid import UUID

from adaura.adapters.public_web import PublicWebFetcher
from adaura.adapters.references import RETRIEVE_TASK
from adaura.workers import retrieval
from adaura.workers.brokers import batch
from adaura.workers.resources import require_pool, wakeups

fetcher = PublicWebFetcher()


@batch.task(task_name=RETRIEVE_TASK)
async def retrieve_reference(business_id: str, job_id: str, reference_site_id: str) -> str:
    return await retrieval.retrieve_reference(
        require_pool(),
        fetcher,
        UUID(business_id),
        UUID(job_id),
        UUID(reference_site_id),
        wakeups,
    )
