"""Read one competitor reference and record the outcome (FR-022, FR-023).

The worker reloads the job and the site inside the business's own RLS context before acting,
fetches outside any transaction, and records either a document or a failure reason. A failed
read is a normal, final outcome: planning proceeds without that context until the user retries.
"""

import logging
import os
import socket
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.jobs import finish_job, start_job
from adaura.adapters.public_web import FETCHER_VERSION, PageFetcher
from adaura.adapters.references import load_for_retrieval, record_document, record_failure
from adaura.adapters.tenancy import business_transaction
from adaura.domain.brand.references import FAILURE_MESSAGES
from adaura.domain.campaigns.jobs import JobStatus

log = logging.getLogger(__name__)
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}"
REMOVED_MESSAGE = "The reference was removed before it could be read."


async def retrieve_reference(
    pool: AsyncConnectionPool,
    fetcher: PageFetcher,
    business_id: UUID,
    job_id: UUID,
    site_id: UUID,
) -> str:
    async with business_transaction(pool, business_id) as conn:
        if not await start_job(conn, job_id, WORKER_ID):
            return "duplicate"  # Already finished: a replayed or redelivered message.
        site = await load_for_retrieval(conn, site_id)
        if site is None:
            await finish_job(conn, job_id, JobStatus.FAILED, REMOVED_MESSAGE)
            return "removed"
    url = site[0]

    outcome = await fetcher.fetch(url)

    async with business_transaction(pool, business_id) as conn:
        current = await load_for_retrieval(conn, site_id)
        if current is None or current[0] != url:
            await finish_job(conn, job_id, JobStatus.FAILED, REMOVED_MESSAGE)
            return "removed"
        if outcome.ok:
            assert outcome.text is not None and outcome.content_sha256 is not None
            await record_document(
                conn,
                business_id=business_id,
                site_id=site_id,
                source_url=outcome.final_url or url,
                title=outcome.title,
                body_text=outcome.text,
                content_sha256=outcome.content_sha256,
                fetcher_version=FETCHER_VERSION,
            )
            await finish_job(conn, job_id, JobStatus.SUCCEEDED, None)
            return "ready"
        assert outcome.failure is not None
        await record_failure(conn, site_id, outcome.failure)
        await finish_job(conn, job_id, JobStatus.FAILED, FAILURE_MESSAGES[outcome.failure])
        log.info("reference %s not read: %s", site_id, outcome.failure.value)
        return outcome.failure.value
