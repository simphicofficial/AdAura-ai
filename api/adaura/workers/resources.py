"""Per-process worker resources: a database pool, a checkpoint pool for LangGraph threads, the
planner and one Redis client for event wakeups.

Each worker process listens on a single pool. Startup and shutdown hooks are registered on all
brokers, and only the listening broker fires them, so the pool opens exactly once.
"""

from redis.asyncio import Redis
from taskiq import TaskiqEvents, TaskiqState

from adaura.adapters.ai.planner import make_planner
from adaura.adapters.checkpointer import checkpoint_pool
from adaura.adapters.events import Wakeups
from adaura.adapters.postgres import database_pool
from adaura.workers.brokers import brokers, settings

_url = settings.worker_database_url
pool = database_pool(_url.get_secret_value()) if _url else None
checkpoints = checkpoint_pool(_url.get_secret_value()) if _url else None
_key = settings.gemini_api_key
planner = make_planner(settings.ai_provider, _key.get_secret_value() if _key else None,
                       settings.gemini_text_model)
_redis: Redis = Redis.from_url(
    settings.redis_url.get_secret_value(), socket_connect_timeout=5, socket_timeout=5
)
wakeups = Wakeups(_redis, settings.queue_prefix)


def require_pool():  # type: ignore[no-untyped-def]
    if pool is None:
        raise RuntimeError("Workers need ADAURA_WORKER_DATABASE_URL.")
    return pool


async def _open(state: TaskiqState) -> None:
    if pool is not None:
        await pool.open()
    if checkpoints is not None:
        await checkpoints.open()


async def _close(state: TaskiqState) -> None:
    if checkpoints is not None:
        await checkpoints.close()
    if pool is not None:
        await pool.close()
    await _redis.aclose()


for _broker in brokers.values():
    _broker.add_event_handler(TaskiqEvents.WORKER_STARTUP, _open)
    _broker.add_event_handler(TaskiqEvents.WORKER_SHUTDOWN, _close)
