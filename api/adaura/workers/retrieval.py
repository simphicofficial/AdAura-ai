"""Read one competitor reference and record the outcome (FR-022, FR-023).

The task runs inside the durable runtime: it reloads the site in the business's own RLS context,
fetches outside any transaction, and records a document or a failure reason in the same
transaction that ends the job. A failed read is a normal, final outcome: planning proceeds
without that context until the user retries.
"""

import logging
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.events import Wakeups
from adaura.adapters.public_web import FETCHER_VERSION, PageFetcher
from adaura.adapters.references import (
    RETRIEVE_TASK,
    load_for_retrieval,
    record_document,
    record_failure,
)
from adaura.domain.brand.references import FAILURE_MESSAGES
from adaura.domain.campaigns.jobs import NO_RETRY
from adaura.workers.runtime import TaskContext, run_durable

log = logging.getLogger(__name__)
REMOVED_MESSAGE = "The reference was removed before it could be read."


async def retrieve_reference(
    pool: AsyncConnectionPool,
    fetcher: PageFetcher,
    business_id: UUID,
    job_id: UUID,
    site_id: UUID,
    wakeups: Wakeups | None = None,
) -> str:
    """Returns 'duplicate', 'removed', 'ready' or the failure reason."""
    result: list[str] = []

    async def body(ctx: TaskContext) -> None:
        async with ctx.transaction() as conn:
            site = await load_for_retrieval(conn, site_id)
            if site is None:
                await ctx.fail(conn, REMOVED_MESSAGE, "removed")
                result.append("removed")
                return
        url = site[0]

        outcome = await fetcher.fetch(url)

        async with ctx.transaction() as conn:
            current = await load_for_retrieval(conn, site_id)
            if current is None or current[0] != url:
                await ctx.fail(conn, REMOVED_MESSAGE, "removed")
                result.append("removed")
                return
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
                await ctx.succeed(conn)
                result.append("ready")
                return
            assert outcome.failure is not None
            await record_failure(conn, site_id, outcome.failure)
            await ctx.fail(conn, FAILURE_MESSAGES[outcome.failure], outcome.failure.value)
            log.info("reference %s not read: %s", site_id, outcome.failure.value)
            result.append(outcome.failure.value)

    runtime_outcome = await run_durable(
        pool, business_id, job_id, RETRIEVE_TASK, NO_RETRY, body, wakeups=wakeups
    )
    return result[0] if result else runtime_outcome
