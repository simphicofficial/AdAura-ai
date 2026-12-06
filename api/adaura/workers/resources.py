"""Per-process worker resources: a database pool, the planner, private file storage, the image
checker and one Redis client for event wakeups. The interactive worker also opens a checkpoint
pool for LangGraph threads.

Each worker process listens on a single pool. Startup and shutdown hooks are registered on all
brokers, and only the listening broker fires them, so the pool opens exactly once. Pool sizes
come from settings and together stay inside the connection budget (``settings.py``).
"""

from redis.asyncio import Redis
from taskiq import TaskiqEvents, TaskiqState

from adaura.adapters.ai.planner import make_planner
from adaura.adapters.checkpointer import checkpoint_pool
from adaura.adapters.events import Wakeups
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.postgres import database_pool
from adaura.adapters.storage import ObjectStore, UnavailableStorage, make_storage
from adaura.workers import process
from adaura.workers.brokers import brokers, settings

_serving = process.serving or "interactive"
_url = settings.worker_database_url
pool = database_pool(_url.get_secret_value(), settings.pool_size(_serving)) if _url else None
checkpoints = (
    checkpoint_pool(_url.get_secret_value(), settings.checkpoint_pool_size)
    if _url and _serving == "interactive" else None
)
_storage_key = settings.supabase_secret_key
_storage = make_storage(settings.supabase_url,
                        _storage_key.get_secret_value() if _storage_key else None,
                        settings.storage_bucket)
# Without storage settings every call fails as unavailable, so a queued check ends with a
# clear reason instead of staying pending.
storage: ObjectStore = _storage or UnavailableStorage()
image_checker = ImageChecker(settings.image_concurrency)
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
    if _storage is not None:
        await _storage.aclose()
    await _redis.aclose()


for _broker in brokers.values():
    _broker.add_event_handler(TaskiqEvents.WORKER_STARTUP, _open)
    _broker.add_event_handler(TaskiqEvents.WORKER_SHUTDOWN, _close)
