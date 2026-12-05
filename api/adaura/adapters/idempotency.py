"""Idempotency keys in Postgres, scoped by business, user and command under RLS."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID

from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.idempotency import Decision, StoredKey, decide


@dataclass(frozen=True)
class Begin:
    decision: Decision
    record_id: UUID | None = None
    status: int | None = None
    body: Any = None


class IdempotencyStore(Protocol):
    async def begin(self, member: Member, command: str, key: str, request_hash: str) -> Begin: ...

    async def complete(self, member: Member, record_id: UUID, status: int, body: Any) -> None: ...

    async def abandon(self, member: Member, record_id: UUID) -> None: ...


class PostgresIdempotencyStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def begin(self, member: Member, command: str, key: str, request_hash: str) -> Begin:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "insert into adaura.idempotency_keys"
                " (business_id, user_id, command, idempotency_key, request_hash)"
                " values (%s, %s, %s, %s, %s)"
                " on conflict (business_id, user_id, command, idempotency_key) do nothing"
                " returning id",
                (member.business_id, member.user_id, command, key, request_hash),
            )
            inserted = await cursor.fetchone()
            if inserted:
                return Begin(Decision.RUN, inserted[0])
            cursor = await conn.execute(
                "select id, request_hash, created_at, expires_at, completed_at, response_status,"
                " response_body, now() from adaura.idempotency_keys"
                " where business_id = %s and user_id = %s and command = %s"
                " and idempotency_key = %s for update",
                (member.business_id, member.user_id, command, key),
            )
            row = await cursor.fetchone()
            if row is None:  # removed between the two statements; the client may retry
                return Begin(Decision.IN_PROGRESS)
            stored = StoredKey(row[1], row[2], row[3], row[4], row[5], row[6])
            decision = decide(stored, request_hash, row[7])
            if decision in (Decision.RUN, Decision.TAKE_OVER):
                await conn.execute(
                    "update adaura.idempotency_keys set request_hash = %s, created_at = now(),"
                    " expires_at = now() + interval '24 hours', completed_at = null,"
                    " response_status = null, response_body = null where id = %s",
                    (request_hash, row[0]),
                )
                return Begin(decision, row[0])
            if decision is Decision.REPLAY:
                return Begin(decision, row[0], row[5], row[6])
            return Begin(decision, row[0])

    async def complete(self, member: Member, record_id: UUID, status: int, body: Any) -> None:
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "update adaura.idempotency_keys set completed_at = %s, response_status = %s,"
                " response_body = %s where id = %s",
                (datetime.now(UTC), status, Jsonb(body), record_id),
            )

    async def abandon(self, member: Member, record_id: UUID) -> None:
        """Free the key for a retry by expiring it; the hourly purge removes the row. The API
        role has no DELETE on this table by design."""
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "update adaura.idempotency_keys set expires_at = now()"
                " where id = %s and completed_at is null",
                (record_id,),
            )
