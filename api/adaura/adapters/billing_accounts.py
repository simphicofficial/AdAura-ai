"""The API's billing records: the catalog, checkout sessions, the Paddle customer and the
subscription summary (FR-128, FR-129, FR-134, FR-136, FR-139).

The API never writes subscriptions, periods or credits: those change only from verified
Paddle events in the worker. Every read and write runs in the member's RLS context.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol
from uuid import UUID

from psycopg import errors
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_transaction

Kind = Literal["subscription", "top_up"]


class CheckoutBusy(Exception):
    """Another checkout for this business is being created right now."""


@dataclass(frozen=True)
class CatalogItem:
    id: UUID
    code: str
    name: str
    kind: Kind
    paddle_price_id: str
    price_minor: int | None
    currency: str | None
    monthly_credits: int
    top_up_credits: int
    campaign_slots: int | None
    connected_accounts: int | None
    tier_rank: int | None


@dataclass(frozen=True)
class SubscriptionSummary:
    """``plan`` is what Paddle charges at the renewal; ``paid_plan`` is what the running month is
    paid at. They differ only while a downgrade waits (``adaura.effective_plan``)."""

    paddle_subscription_id: str
    paddle_customer_id: str
    plan_code: str
    status: str
    current_period_end: datetime | None
    next_billed_at: datetime | None
    scheduled_change: str | None
    scheduled_change_at: datetime | None
    renewal_failed_at: datetime | None
    plan_name: str
    paddle_price_id: str
    paid_plan_code: str
    paid_plan_name: str
    paid_tier_rank: int


@dataclass(frozen=True)
class Session:
    id: UUID
    plan_code: str
    kind: Kind
    paddle_transaction_id: str | None


class BillingStore(Protocol):
    async def catalog(self) -> list[CatalogItem]: ...

    async def subscription(self, member: Member) -> SubscriptionSummary | None: ...

    async def upgrade_credits(self, member: Member, plan: CatalogItem) -> int: ...

    async def reusable_session(self, member: Member, plan: CatalogItem) -> Session | None: ...

    async def open_session(self, member: Member, plan: CatalogItem) -> UUID: ...

    async def attach_transaction(self, member: Member, session_id: UUID, txn: str) -> None: ...

    async def abandon_session(self, member: Member, session_id: UUID) -> None: ...

    async def customer(self, member: Member) -> str | None: ...

    async def save_customer(self, member: Member, customer_id: str) -> str: ...


_CATALOG = (
    "select id, code, name, kind::text, paddle_price_id, price_minor, currency,"
    " monthly_credits, top_up_credits, campaign_slots, connected_accounts, tier_rank"
    " from adaura.plan_catalog where active order by kind, tier_rank nulls last, code"
)


class PostgresBillingStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def catalog(self) -> list[CatalogItem]:
        async with self._pool.connection() as conn:
            rows = await (await conn.execute(_CATALOG)).fetchall()
        return [CatalogItem(*row) for row in rows]

    async def subscription(self, member: Member) -> SubscriptionSummary | None:
        async with tenant_transaction(self._pool, member) as conn:
            row = await (await conn.execute(
                "select s.paddle_subscription_id, s.paddle_customer_id, p.code, s.status::text,"
                " s.current_period_end, s.next_billed_at, s.scheduled_change,"
                " s.scheduled_change_at, s.renewal_failed_at, p.name, p.paddle_price_id,"
                " paid.code, paid.name, coalesce(paid.tier_rank, 0)"
                " from adaura.subscriptions s join adaura.plan_catalog p on p.id = s.plan_id"
                " join adaura.plan_catalog paid on paid.id = adaura.effective_plan(s.id)"
                " where s.business_id = %s and s.status <> 'canceled'",
                (member.business_id,),
            )).fetchone()
        return SubscriptionSummary(*row) if row else None

    async def upgrade_credits(self, member: Member, plan: CatalogItem) -> int:
        """The credits an upgrade to ``plan`` would add now, by the formula the grant uses."""
        async with tenant_transaction(self._pool, member) as conn:
            row = await (await conn.execute(
                "select adaura.upgrade_credits(adaura.effective_plan(s.id), %s,"
                " s.current_period_start, s.current_period_end, now())"
                " from adaura.subscriptions s"
                " where s.business_id = %s and s.status <> 'canceled'",
                (plan.id, member.business_id),
            )).fetchone()
        return int(row[0]) if row else 0

    async def reusable_session(self, member: Member, plan: CatalogItem) -> Session | None:
        async with tenant_transaction(self._pool, member) as conn:
            row = await (await conn.execute(
                "select id, paddle_transaction_id from adaura.checkout_sessions"
                " where business_id = %s and plan_id = %s and status = 'open'"
                " and paddle_transaction_id is not null and expires_at > now()"
                " order by created_at desc limit 1",
                (member.business_id, plan.id),
            )).fetchone()
        return Session(row[0], plan.code, plan.kind, row[1]) if row else None

    async def open_session(self, member: Member, plan: CatalogItem) -> UUID:
        """Expire this kind's other open sessions, then open one. A concurrent request that
        got there first makes this one ``CheckoutBusy``."""
        try:
            async with tenant_transaction(self._pool, member) as conn:
                await conn.execute(
                    "update adaura.checkout_sessions set status = 'expired'"
                    " where business_id = %s and kind = %s::adaura.catalog_kind"
                    " and status = 'open'",
                    (member.business_id, plan.kind),
                )
                row = await (await conn.execute(
                    "insert into adaura.checkout_sessions (business_id, plan_id, kind, created_by)"
                    " values (%s, %s, %s::adaura.catalog_kind, %s) returning id",
                    (member.business_id, plan.id, plan.kind, member.user_id),
                )).fetchone()
        except errors.UniqueViolation as error:
            raise CheckoutBusy from error
        assert row is not None
        return UUID(str(row[0]))

    async def attach_transaction(self, member: Member, session_id: UUID, txn: str) -> None:
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "update adaura.checkout_sessions set paddle_transaction_id = %s"
                " where business_id = %s and id = %s",
                (txn, member.business_id, session_id),
            )

    async def abandon_session(self, member: Member, session_id: UUID) -> None:
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "update adaura.checkout_sessions set status = 'expired'"
                " where business_id = %s and id = %s and status = 'open'",
                (member.business_id, session_id),
            )

    async def customer(self, member: Member) -> str | None:
        async with tenant_transaction(self._pool, member) as conn:
            row = await (await conn.execute(
                "select paddle_customer_id from adaura.paddle_customers where business_id = %s",
                (member.business_id,),
            )).fetchone()
        return str(row[0]) if row else None

    async def save_customer(self, member: Member, customer_id: str) -> str:
        """Record the customer once; a concurrent first checkout keeps the first one."""
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "insert into adaura.paddle_customers (business_id, paddle_customer_id)"
                " values (%s, %s) on conflict (business_id) do nothing",
                (member.business_id, customer_id),
            )
            row = await (await conn.execute(
                "select paddle_customer_id from adaura.paddle_customers where business_id = %s",
                (member.business_id,),
            )).fetchone()
        assert row is not None
        return str(row[0])
