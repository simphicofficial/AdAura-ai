"""Tasks on the batch pool. Imported by ``adaura.workers.run batch`` before it listens."""

from uuid import UUID

from taskiq import TaskiqEvents, TaskiqState

from adaura.adapters.postgres import database_pool
from adaura.adapters.public_web import PublicWebFetcher
from adaura.adapters.references import RETRIEVE_TASK
from adaura.workers import retrieval
from adaura.workers.brokers import batch, settings

url = settings.worker_database_url
pool = database_pool(url.get_secret_value()) if url else None
fetcher = PublicWebFetcher()


@batch.on_event(TaskiqEvents.WORKER_STARTUP)
async def open_pool(state: TaskiqState) -> None:
    if pool is not None:
        await pool.open()


@batch.on_event(TaskiqEvents.WORKER_SHUTDOWN)
async def close_pool(state: TaskiqState) -> None:
    if pool is not None:
        await pool.close()


@batch.task(task_name=RETRIEVE_TASK)
async def retrieve_reference(business_id: str, job_id: str, reference_site_id: str) -> str:
    if pool is None:
        raise RuntimeError("The batch worker needs ADAURA_WORKER_DATABASE_URL.")
    return await retrieval.retrieve_reference(
        pool, fetcher, UUID(business_id), UUID(job_id), UUID(reference_site_id)
    )
