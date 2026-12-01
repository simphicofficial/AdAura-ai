import asyncio
from typing import Literal

from fastapi import APIRouter, Request, Response, status
from psycopg import Error as PostgresError
from psycopg_pool import AsyncConnectionPool, PoolTimeout
from pydantic import BaseModel
from redis.asyncio import Redis
from redis.exceptions import RedisError

router = APIRouter(tags=["operations"])


class Health(BaseModel):
    status: Literal["ok"]
    service: Literal["adaura-api"]


class Readiness(BaseModel):
    status: Literal["ready", "unavailable"]
    postgres: bool
    redis: bool


@router.get("/health", operation_id="health")
async def health() -> Health:
    return Health(status="ok", service="adaura-api")


async def postgres_ready(pool: AsyncConnectionPool | None) -> bool:
    if pool is None:
        return False
    try:
        async with asyncio.timeout(3), pool.connection() as connection:
            await connection.execute("select 1")
        return True
    except (PostgresError, PoolTimeout, TimeoutError, OSError):
        return False


async def redis_ready(client: Redis) -> bool:
    try:
        async with asyncio.timeout(3):
            return bool(await client.execute_command("PING"))
    except (RedisError, TimeoutError, OSError):
        return False


@router.get("/ready", operation_id="readiness", responses={503: {"model": Readiness}})
async def readiness(request: Request, response: Response) -> Readiness:
    postgres, redis = await asyncio.gather(
        postgres_ready(request.app.state.postgres),
        redis_ready(request.app.state.redis),
    )
    ready = postgres and redis
    if not ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return Readiness(status="ready" if ready else "unavailable", postgres=postgres, redis=redis)
