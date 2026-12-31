"""Progress events for SSE (FR-123, FR-124). Postgres holds the durable, ordered stream per
business; Redis pub/sub only wakes listeners early. A lost wakeup costs at most one poll
interval, never an event, because readers always re-read Postgres from their cursor."""

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool
from redis.asyncio import Redis
from redis.asyncio.client import PubSub

from adaura.adapters.tenancy import Member, tenant_read

log = logging.getLogger(__name__)


def wakeup_channel(prefix: str, business_id: UUID) -> str:
    return f"{prefix}:events:{business_id}"


@dataclass(frozen=True)
class ProgressEvent:
    sequence: int
    event_type: str
    job_id: UUID | None
    step: str | None
    outcome: str | None
    message: str | None
    data: dict[str, Any]
    created_at: datetime


async def load_last_sequence(conn: AsyncConnection, business_id: UUID) -> int:
    cursor = await conn.execute(
        "select coalesce(max(sequence), 0) from adaura.progress_events where business_id = %s",
        (business_id,),
    )
    row = await cursor.fetchone()
    return int(row[0]) if row else 0


class EventStore(Protocol):
    async def after(self, member: Member, sequence: int, limit: int) -> list[ProgressEvent]: ...

    async def last_sequence(self, member: Member) -> int: ...


class PostgresEventStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def after(self, member: Member, sequence: int, limit: int) -> list[ProgressEvent]:
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                "select sequence, event_type, job_id, step, outcome, message, data, created_at"
                " from adaura.progress_events where business_id = %s and sequence > %s"
                " order by sequence limit %s",
                (member.business_id, sequence, limit),
            )
            rows = await cursor.fetchall()
        return [ProgressEvent(r[0], r[1], r[2], r[3], r[4], r[5], dict(r[6]), r[7]) for r in rows]

    async def last_sequence(self, member: Member) -> int:
        async with tenant_read(self._pool, member) as conn:
            return await load_last_sequence(conn, member.business_id)


class Wakeups:
    """Best-effort publish after a commit. Failures are logged and ignored by design."""

    def __init__(self, redis: Redis | None, prefix: str) -> None:
        self._redis = redis
        self._prefix = prefix

    async def publish(self, business_id: UUID) -> None:
        if self._redis is None:
            return
        try:
            await self._redis.publish(wakeup_channel(self._prefix, business_id), "1")
        except Exception as error:  # noqa: BLE001 -- a wakeup is an optimisation only
            log.warning("event wakeup not published: %s", type(error).__name__)


class Listener(Protocol):
    async def wait(self, seconds: float) -> bool:
        """Return True when woken early, False on timeout."""
        ...


class PollingListener:
    """No Redis: every wait is a plain sleep, so readers fall back to polling."""

    async def wait(self, seconds: float) -> bool:
        await asyncio.sleep(seconds)
        return False


class RedisListener:
    def __init__(self, pubsub: PubSub) -> None:
        self._pubsub = pubsub

    async def wait(self, seconds: float) -> bool:
        try:
            message = await self._pubsub.get_message(ignore_subscribe_messages=True,
                                                     timeout=seconds)
        except Exception as error:  # noqa: BLE001 -- degrade to polling
            log.warning("event wakeup listen failed: %s", type(error).__name__)
            await asyncio.sleep(seconds)
            return False
        return message is not None


@contextlib.asynccontextmanager
async def listen(redis: Redis | None, prefix: str, business_id: UUID) -> AsyncIterator[Listener]:
    """Subscribe to one business's wakeups. Any Redis failure yields a polling listener."""
    if redis is None:
        yield PollingListener()
        return
    pubsub = redis.pubsub()
    try:
        await pubsub.subscribe(wakeup_channel(prefix, business_id))
    except Exception as error:  # noqa: BLE001 -- degrade to polling
        log.warning("event wakeup subscribe failed: %s", type(error).__name__)
        with contextlib.suppress(Exception):
            await pubsub.aclose()
        yield PollingListener()
        return
    try:
        yield RedisListener(pubsub)
    finally:
        with contextlib.suppress(Exception):
            await pubsub.unsubscribe()
            await pubsub.aclose()
