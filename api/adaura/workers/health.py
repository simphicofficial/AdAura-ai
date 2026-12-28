"""The scheduler's queue-health heartbeat (D45 deployment).

Once a minute the active scheduler writes one log line, ``scheduler heartbeat``, with its
lease holder and, per pool, the messages waiting in Redis (``waiting``: not yet delivered),
those delivered but not yet acknowledged (``running``) and the connected consumers. The
deployed alerts are built on this line: no heartbeat for 15 minutes means the scheduler is
down; ``waiting`` above zero on three heartbeats in a row means a pool is not draining.
Workers have no HTTP endpoint, so this is how operators see that work flows.

``work_lost`` is the second line an alert waits for: a piece of work was given up for good.
"""

import logging
from collections.abc import Awaitable, Callable, Iterable
from typing import Any, Protocol
from uuid import UUID

from psycopg_pool import AsyncConnectionPool
from redis.exceptions import RedisError

log = logging.getLogger("adaura.scheduler")

Depth = dict[str, int | None]


class StreamInfo(Protocol):
    def xinfo_groups(self, name: str) -> Awaitable[list[dict[Any, Any]]]: ...


def report_lost_work(reason: str, task: str, reference: UUID) -> None:
    """Work that no retry will finish. The ``billing-inbox`` alert emails the owner; the row is
    kept in ``adaura.dead_letters``. IDs and names only, never what the work was about."""
    log.error("work_lost reason=%s task=%s id=%s", reason, task, reference)


def _text(value: object) -> str:
    return value.decode() if isinstance(value, bytes) else str(value)


async def queue_depths(redis: StreamInfo, prefix: str,
                       pools: Iterable[str]) -> dict[str, Depth | None]:
    """Per pool: its consumer group's counts, or None when the stream or group is missing
    or Redis does not answer."""
    depths: dict[str, Depth | None] = {}
    for pool in pools:
        try:
            groups = await redis.xinfo_groups(f"{prefix}:{pool}")
        except (RedisError, OSError):
            depths[pool] = None
            continue
        group = next((g for g in groups if _text(g.get("name")) == pool), None)
        depths[pool] = None if group is None else {
            "waiting": group.get("lag"),
            "running": group.get("pending"),
            "consumers": group.get("consumers"),
        }
    return depths


def heartbeat(redis: StreamInfo, prefix: str, pools: Iterable[str],
              holder: str) -> Callable[[AsyncConnectionPool], Awaitable[object]]:
    names = list(pools)

    async def tick(pool: AsyncConnectionPool) -> object:
        depths = await queue_depths(redis, prefix, names)
        log.info("scheduler heartbeat", extra={"holder": holder, "queues": depths})
        return depths

    return tick
