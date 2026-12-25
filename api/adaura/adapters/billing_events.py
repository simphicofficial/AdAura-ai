"""Paddle events in Postgres: the API saves verified events, the batch worker applies them
(FR-130, FR-134, FR-137, FR-138, D52).

Every change to subscriptions, periods and credits goes through the worker-only definer
functions of ``20261215190553_billing_sync``; each is keyed on a Paddle ID, so applying the
same event twice changes nothing.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

from psycopg import errors
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import business_transaction
from adaura.domain.billing.paddle_events import PaidPeriod, SubscriptionSnapshot

PROCESS_TASK = "billing.process_paddle_event"


class UnknownPrice(Exception):
    """The price is not in AdAura's catalog, so the event is not AdAura's to apply."""


class PaddleInbox(Protocol):
    async def receive(self, event_id: str, event_type: str, occurred_at: datetime,
                      payload: dict[str, Any]) -> bool: ...


class PostgresPaddleInbox:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def receive(self, event_id: str, event_type: str, occurred_at: datetime,
                      payload: dict[str, Any]) -> bool:
        async with self._pool.connection() as conn, conn.transaction():
            row = await (await conn.execute(
                "select adaura.receive_paddle_event(%s, %s, %s, %s)",
                (event_id, event_type, occurred_at, Jsonb(payload)),
            )).fetchone()
        return bool(row and row[0])


@dataclass(frozen=True)
class InboxRow:
    id: UUID
    payload: dict[str, Any]
    attempts: int


class BillingEvents(Protocol):
    async def claim(self, inbox_id: UUID) -> InboxRow | None: ...

    async def finish(self, inbox_id: UUID, outcome: str, business_id: UUID | None,
                     note: str | None) -> None: ...

    async def retry_later(self, inbox_id: UUID, error: str) -> None: ...

    async def pending(self, older_than_seconds: int, limit: int) -> list[tuple[UUID, int]]: ...

    async def requeue(self, inbox_id: UUID, attempts: int) -> None: ...

    async def business_for_subscription(self, subscription_id: str) -> UUID | None: ...

    async def business_for_transaction(self, transaction_id: str) -> UUID | None: ...

    async def session_matches(self, business_id: UUID, checkout_id: UUID, kind: str,
                              price_id: str | None) -> bool: ...

    async def complete_session(self, business_id: UUID, checkout_id: UUID,
                               transaction_id: str) -> None: ...

    async def apply_snapshot(self, business_id: UUID, snap: SubscriptionSnapshot) -> str: ...

    async def apply_period(self, business_id: UUID, work: PaidPeriod) -> bool: ...

    async def grant_top_up(self, business_id: UUID, transaction_id: str, price_id: str) -> bool:
        ...

    async def top_up_credits(self, business_id: UUID, transaction_id: str) -> int: ...

    async def correct_top_up(self, business_id: UUID, adjustment_id: str, credits: int) -> int:
        ...

    async def open_subscriptions(self) -> list[tuple[UUID, str]]: ...


class PostgresBillingEvents:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def claim(self, inbox_id: UUID) -> InboxRow | None:
        async with self._pool.connection() as conn, conn.transaction():
            row = await (await conn.execute(
                "update adaura.inbox_events set attempts = attempts + 1"
                " where id = %s and provider = 'paddle' and processed_at is null"
                " returning payload, attempts",
                (inbox_id,),
            )).fetchone()
        return InboxRow(inbox_id, dict(row[0]), int(row[1])) if row else None

    async def finish(self, inbox_id: UUID, outcome: str, business_id: UUID | None,
                     note: str | None) -> None:
        async with self._pool.connection() as conn, conn.transaction():
            await conn.execute(
                "update adaura.inbox_events set processed_at = now(), outcome = %s,"
                " business_id = coalesce(%s, business_id), last_error = %s where id = %s",
                (outcome, business_id, note, inbox_id),
            )

    async def retry_later(self, inbox_id: UUID, error: str) -> None:
        async with self._pool.connection() as conn, conn.transaction():
            await conn.execute("update adaura.inbox_events set last_error = %s where id = %s",
                               (error[:500], inbox_id))

    async def pending(self, older_than_seconds: int, limit: int) -> list[tuple[UUID, int]]:
        async with self._pool.connection() as conn:
            rows = await (await conn.execute(
                "select id, attempts from adaura.inbox_events where provider = 'paddle'"
                " and processed_at is null"
                " and received_at < now() - make_interval(secs => %s)"
                " order by received_at limit %s",
                (older_than_seconds, limit),
            )).fetchall()
        return [(UUID(str(row[0])), int(row[1])) for row in rows]

    async def requeue(self, inbox_id: UUID, attempts: int) -> None:
        # No conflict target: naming the column needs SELECT on the outbox, which the worker
        # role does not have. Only ``operation_key`` can repeat.
        async with self._pool.connection() as conn, conn.transaction():
            await conn.execute(
                "insert into adaura.outbox (operation_key, pool, task_name, payload)"
                " values (%s, 'batch', %s, %s) on conflict do nothing",
                (f"paddle-event:{inbox_id}:{attempts}", PROCESS_TASK,
                 Jsonb({"inbox_id": str(inbox_id)})),
            )

    async def business_for_subscription(self, subscription_id: str) -> UUID | None:
        return await self._lookup("select adaura.paddle_subscription_business(%s)",
                                   subscription_id)

    async def business_for_transaction(self, transaction_id: str) -> UUID | None:
        return await self._lookup("select adaura.paddle_transaction_business(%s)",
                                  transaction_id)

    async def _lookup(self, query: str, value: str) -> UUID | None:
        async with self._pool.connection() as conn:
            row = await (await conn.execute(query, (value,))).fetchone()
        return UUID(str(row[0])) if row and row[0] else None

    async def session_matches(self, business_id: UUID, checkout_id: UUID, kind: str,
                              price_id: str | None) -> bool:
        async with business_transaction(self._pool, business_id) as conn:
            row = await (await conn.execute(
                "select 1 from adaura.checkout_sessions s"
                " join adaura.plan_catalog p on p.id = s.plan_id"
                " where s.business_id = %s and s.id = %s and s.kind = %s::adaura.catalog_kind"
                " and (%s::text is null or p.paddle_price_id = %s)",
                (business_id, checkout_id, kind, price_id, price_id),
            )).fetchone()
        return row is not None

    async def complete_session(self, business_id: UUID, checkout_id: UUID,
                               transaction_id: str) -> None:
        async with business_transaction(self._pool, business_id) as conn:
            await conn.execute(
                "update adaura.checkout_sessions set status = 'completed',"
                " completed_at = coalesce(completed_at, now()),"
                " paddle_transaction_id = coalesce(paddle_transaction_id, %s)"
                " where business_id = %s and id = %s and status <> 'completed'",
                (transaction_id, business_id, checkout_id),
            )

    async def apply_snapshot(self, business_id: UUID, snap: SubscriptionSnapshot) -> str:
        try:
            async with business_transaction(self._pool, business_id) as conn:
                await conn.execute(
                    "insert into adaura.paddle_customers (business_id, paddle_customer_id)"
                    " values (%s, %s) on conflict (business_id) do nothing",
                    (business_id, snap.customer_id),
                )
                row = await (await conn.execute(
                    "select adaura.apply_subscription_snapshot(%s, %s, %s,"
                    " %s::adaura.subscription_status, %s, %s, %s, %s, %s, %s)",
                    (snap.id, snap.customer_id, snap.price_id, snap.status, snap.period_start,
                     snap.period_end, snap.next_billed_at, snap.scheduled_change,
                     snap.scheduled_change_at, snap.updated_at),
                )).fetchone()
        except errors.NoDataFound as error:
            raise UnknownPrice(snap.price_id) from error
        assert row is not None
        return str(row[0])

    async def apply_period(self, business_id: UUID, work: PaidPeriod) -> bool:
        async with business_transaction(self._pool, business_id) as conn:
            row = await (await conn.execute(
                "select adaura.apply_paid_period(%s, %s, %s, %s)",
                (work.subscription_id, work.transaction_id, work.starts_at, work.ends_at),
            )).fetchone()
        return bool(row and row[0])

    async def grant_top_up(self, business_id: UUID, transaction_id: str, price_id: str) -> bool:
        try:
            async with business_transaction(self._pool, business_id) as conn:
                row = await (await conn.execute("select adaura.grant_top_up(%s, %s)",
                                                (transaction_id, price_id))).fetchone()
        except errors.NoDataFound as error:
            raise UnknownPrice(price_id) from error
        return bool(row and row[0])

    async def top_up_credits(self, business_id: UUID, transaction_id: str) -> int:
        async with business_transaction(self._pool, business_id) as conn:
            row = await (await conn.execute(
                "select coalesce(sum(amount), 0) from adaura.credit_ledger"
                " where business_id = %s and bucket = 'top_up' and entry_type = 'grant'"
                " and source_key = %s",
                (business_id, f"topup:{transaction_id}"),
            )).fetchone()
        return int(row[0]) if row else 0

    async def correct_top_up(self, business_id: UUID, adjustment_id: str, credits: int) -> int:
        async with business_transaction(self._pool, business_id) as conn:
            row = await (await conn.execute("select adaura.correct_top_up(%s, %s)",
                                            (adjustment_id, credits))).fetchone()
        return int(row[0]) if row else 0

    async def open_subscriptions(self) -> list[tuple[UUID, str]]:
        async with self._pool.connection() as conn:
            rows = await (await conn.execute(
                "select business_id, paddle_subscription_id"
                " from adaura.open_paddle_subscriptions()")).fetchall()
        return [(UUID(str(row[0])), str(row[1])) for row in rows]
