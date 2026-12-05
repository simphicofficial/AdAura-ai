"""Sliding-window rate limits in Redis (D20).

One sorted set per bucket, business and user holds the request times inside the window. A Lua
script trims, counts and admits atomically, so concurrent API replicas share one budget.
Use a cache Redis (``ADAURA_CACHE_REDIS_URL``) when one is configured, keeping the queue
Redis free of evictable keys. If Redis is unreachable the request is admitted and a warning
logged: a limiter outage must not take the API down (recorded in THREAT-MODEL).
"""

import logging
import math
import time
from dataclasses import dataclass
from typing import Protocol
from uuid import uuid4

from redis.asyncio import Redis

from adaura.domain.rate_limits import Limit

log = logging.getLogger(__name__)

SLIDING_WINDOW = """
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, count, tonumber(oldest[2])}
end
redis.call('ZADD', key, now, ARGV[4])
redis.call('PEXPIRE', key, window)
return {1, count + 1, 0}
"""


@dataclass(frozen=True)
class Verdict:
    allowed: bool
    remaining: int
    retry_after: int = 0


class RateLimiter(Protocol):
    async def check(self, scope: str, limit: Limit) -> Verdict: ...


class RedisRateLimiter:
    def __init__(self, redis: Redis, prefix: str) -> None:
        self._redis = redis
        self._prefix = prefix
        self._script = redis.register_script(SLIDING_WINDOW)

    async def check(self, scope: str, limit: Limit, now_ms: int | None = None) -> Verdict:
        now = now_ms if now_ms is not None else int(time.time() * 1000)
        window = limit.window_seconds * 1000
        try:
            allowed, count, oldest = await self._script(
                keys=[f"{self._prefix}:rl:{scope}"],
                args=[now, window, limit.requests, f"{now}:{uuid4().hex[:8]}"],
            )
        except Exception as error:  # noqa: BLE001 -- fail open, see module docstring
            log.warning("rate limiter unavailable: %s", type(error).__name__)
            return Verdict(True, limit.requests)
        if allowed:
            return Verdict(True, max(limit.requests - int(count), 0))
        wait = max(math.ceil((int(oldest) + window - now) / 1000), 1)
        return Verdict(False, 0, wait)


class StreamSlots(Protocol):
    async def acquire(self, scope: str, limit: int) -> bool: ...

    async def release(self, scope: str) -> None: ...


class RedisStreamSlots:
    """Count open event streams per user. The key expires so a crashed API replica cannot
    leak slots for longer than one stream lifetime. Fails open like the rate limiter."""

    def __init__(self, redis: Redis, prefix: str, ttl_seconds: int) -> None:
        self._redis = redis
        self._prefix = prefix
        self._ttl = ttl_seconds

    def _key(self, scope: str) -> str:
        return f"{self._prefix}:streams:{scope}"

    async def acquire(self, scope: str, limit: int) -> bool:
        key = self._key(scope)
        try:
            count = int(await self._redis.incr(key))
            await self._redis.expire(key, self._ttl)
            if count > limit:
                await self._redis.decr(key)
                return False
        except Exception as error:  # noqa: BLE001
            log.warning("stream slots unavailable: %s", type(error).__name__)
        return True

    async def release(self, scope: str) -> None:
        try:
            await self._redis.decr(self._key(scope))
        except Exception as error:  # noqa: BLE001
            log.warning("stream slot not released: %s", type(error).__name__)
