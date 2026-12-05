"""Read the business's entitlement and usage in its own RLS context (FR-128, FR-136 to FR-138)."""

from typing import Protocol

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.billing.entitlements import (
    NO_PLAN,
    Entitlement,
    EntitlementSource,
    Usage,
    WriteMode,
)


async def current_entitlement(conn: AsyncConnection) -> Entitlement:
    cursor = await conn.execute(
        "select plan_code, plan_name, campaign_slots, connected_accounts, write_mode, source"
        " from adaura.current_entitlement()"
    )
    row = await cursor.fetchone()
    if row is None:
        return NO_PLAN
    return Entitlement(row[0], row[1], int(row[2]), int(row[3]), WriteMode(row[4]),
                       EntitlementSource(row[5]))


class EntitlementStore(Protocol):
    async def current(self, member: Member) -> Entitlement: ...

    async def usage(self, member: Member) -> Usage: ...


class PostgresEntitlementStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def current(self, member: Member) -> Entitlement:
        async with tenant_transaction(self._pool, member) as conn:
            return await current_entitlement(conn)

    async def usage(self, member: Member) -> Usage:
        async with tenant_transaction(self._pool, member) as conn:
            entitlement = await current_entitlement(conn)
            cursor = await conn.execute(
                "select coalesce(u.campaign_slots_used, 0), coalesce(u.connected_accounts_used, 0),"
                " b.monthly_available, b.top_up_available"
                " from adaura.credit_balances b"
                " left join adaura.quota_usage u on u.business_id = b.business_id"
                " where b.business_id = %s",
                (member.business_id,),
            )
            row = await cursor.fetchone()
        used = row or (0, 0, 0, 0)
        return Usage(entitlement, int(used[0]), int(used[1]), int(used[2]), int(used[3]))
