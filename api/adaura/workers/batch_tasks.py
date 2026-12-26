"""Tasks on the batch pool. Imported by ``adaura.workers.run batch`` before it listens."""

from uuid import UUID

from adaura.adapters.billing_events import PROCESS_TASK, PostgresBillingEvents
from adaura.adapters.email_deliveries import SEND_TASK
from adaura.adapters.public_web import PublicWebFetcher
from adaura.adapters.references import RETRIEVE_TASK
from adaura.adapters.reviews import REVIEW_TASK
from adaura.workers import billing, retrieval
from adaura.workers.brokers import batch
from adaura.workers.email import EmailWorker
from adaura.workers.resources import (
    calls,
    email_sender,
    paddle,
    pool,
    require_pool,
    reviewer,
    wakeups,
)
from adaura.workers.review import ReviewRuntime

fetcher = PublicWebFetcher()
# One runtime per process: it remembers the provider's daily quota between reviews.
reviews = ReviewRuntime(calls, reviewer) if calls is not None else None
# One per process as well: it keeps emails under the service's rate limit.
emails = EmailWorker(pool, email_sender) if pool is not None else None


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


@batch.task(task_name=REVIEW_TASK)
async def review_content(business_id: str, job_id: str, review_id: str | None = None) -> str:
    """The review row names the version and holds the result; the message names the job."""
    if reviews is None:
        raise RuntimeError("Review workers need ADAURA_WORKER_DATABASE_URL.")
    return await reviews.run(UUID(business_id), UUID(job_id), wakeups)


@batch.task(task_name=PROCESS_TASK)
async def process_paddle_event(inbox_id: str) -> str:
    """Apply one verified Paddle event (D52). Without a Paddle key the row stays unprocessed
    and the scheduler's sweep offers it again later."""
    if paddle is None:
        return "no_paddle_key"
    return await billing.process_event(PostgresBillingEvents(require_pool()), paddle,
                                       UUID(inbox_id))


@batch.task(task_name=SEND_TASK)
async def send_email(business_id: str, delivery_id: str) -> str:
    """Send one written email (D56). The row holds the words; the message only names it."""
    if emails is None:
        raise RuntimeError("Email workers need ADAURA_WORKER_DATABASE_URL.")
    return await emails.run(UUID(business_id), UUID(delivery_id))
