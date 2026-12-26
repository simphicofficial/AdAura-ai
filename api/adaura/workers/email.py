"""Send one written email (D56). Runs on the batch pool, one message per attempt.

1. Claim the row, and check again that this person may still get it: a member who left, changed
   role or unsubscribed since it was written is skipped.
2. Send outside any transaction, always with the same content and key, so a repeat after a lost
   answer reaches the service as the same email.
3. Save the outcome. Failures that can pass are tried again until the row expires, before the
   service forgets its key; the rest end the row and are logged for an operator.

A worker that dies in the middle leaves a lease behind; the scheduler offers the row again once
it runs out.
"""

import asyncio
import logging
import time
from datetime import UTC, datetime, timedelta
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.email import EmailError, EmailMessage, EmailReceipt, EmailSender
from adaura.adapters.email.base import MISCONFIGURED, OFF
from adaura.adapters.email_deliveries import Claimed, claim, end, try_later
from adaura.adapters.tenancy import business_transaction
from adaura.domain.campaigns.jobs import RETRYABLE, RetryPolicy, next_delay
from adaura.domain.email_addresses import address_hash

log = logging.getLogger("adaura.email")
POLICY = RetryPolicy(max_attempts=100, base=timedelta(minutes=1), cap=timedelta(hours=1))
# A wrong key or an unverified domain needs an operator; an hour between tries leaves time.
OPERATOR_WAIT = timedelta(hours=1)
SPACING = 0.125  # seconds between two emails: 8 a second, under Resend's 10 for the whole team


class EmailWorker:
    """One per process: it keeps emails apart in time across the tasks of this worker."""

    def __init__(self, pool: AsyncConnectionPool, sender: EmailSender,
                 spacing: float = SPACING) -> None:
        self._pool = pool
        self._sender = sender
        self._spacing = spacing
        self._turn = asyncio.Lock()
        self._next = 0.0

    async def run(self, business_id: UUID, delivery_id: UUID) -> str:
        """Returns a short outcome for logs and tests: 'duplicate', 'skipped', 'sent',
        'retrying' or 'failed'."""
        async with business_transaction(self._pool, business_id) as conn:
            email = await claim(conn, business_id, delivery_id)
            if email is None:
                return "duplicate"
            if email.address is None:
                await end(conn, email, "skipped", code="not_wanted")
                return "skipped"
            if email.expires_at <= datetime.now(UTC):
                log.error("email_failed delivery=%s kind=%s reason=expired", email.id, email.kind)
                await end(conn, email, "failed", code="expired")
                return "failed"
        try:
            receipt = await self._send(email, email.address)
        except EmailError as error:
            return await self._refused(business_id, email, error)
        async with business_transaction(self._pool, business_id) as conn:
            await end(conn, email, "sent", provider=receipt.provider,
                      message_id=receipt.message_id)
        return "sent"

    async def _send(self, email: Claimed, address: str) -> EmailReceipt:
        # The address is part of the key: somebody who changes theirs between two tries gets a
        # new email, not a refusal for changed content.
        message = EmailMessage(
            to=address, subject=email.content.subject, text=email.content.text,
            html=email.content.html, kind=email.kind, reference=str(email.id),
            key=f"{email.kind}/{email.id}/{address_hash(address)[:12]}",
            unsubscribe_url=email.content.unsubscribe_url)
        async with self._turn:
            await asyncio.sleep(max(self._next - time.monotonic(), 0))
            self._next = time.monotonic() + self._spacing
        return await self._sender.send(message)

    async def _refused(self, business_id: UUID, email: Claimed, error: EmailError) -> str:
        operator = error.code in (MISCONFIGURED, OFF)
        wait = (OPERATOR_WAIT if operator
                else next_delay(POLICY, email.attempt, error.retry_after))
        again = ((operator or error.failure in RETRYABLE)
                 and datetime.now(UTC) + wait < email.expires_at)
        report = log.warning if again and not operator else log.error
        report("email_%s delivery=%s kind=%s attempt=%s reason=%s",
               "retry" if again else "failed", email.id, email.kind, email.attempt, error)
        async with business_transaction(self._pool, business_id) as conn:
            if again:
                await try_later(conn, email, wait, error.code)
                return "retrying"
            await end(conn, email, "failed", code=error.code)
        return "failed"
