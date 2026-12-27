"""Per-process worker resources: a database pool, the planner, the image models, the copy
writer, the content reviewer, private file storage, the image checker and one Redis client
for event wakeups. The interactive worker also opens a checkpoint pool for LangGraph threads.

``calls`` is the one copy of the model, storage and metering calls. The interactive pool
uses it for set generation and studio actions, the batch pool for reviews.

Each worker process listens on a single pool. Startup and shutdown hooks are registered on all
brokers, and only the listening broker fires them, so the pool opens exactly once. Pool sizes
come from settings and together stay inside the connection budget (``settings.py``).
"""

import logging

from redis.asyncio import Redis
from taskiq import TaskiqEvents, TaskiqState

from adaura.adapters.ai.copy import make_copy_writer
from adaura.adapters.ai.image import ImageModelError, make_image_model
from adaura.adapters.ai.planner import make_planner
from adaura.adapters.ai.reviewer import make_reviewer
from adaura.adapters.ai.text import make_text_model
from adaura.adapters.ai_usage import PostgresUsageMeter
from adaura.adapters.checkpointer import checkpoint_pool
from adaura.adapters.email import make_email_sender
from adaura.adapters.events import Wakeups
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.paddle import PaddleHttp
from adaura.adapters.postgres import database_pool
from adaura.adapters.storage import ObjectStore, UnavailableStorage, make_storage
from adaura.workers import process
from adaura.workers.brokers import brokers, settings
from adaura.workers.creative_calls import Calls

log = logging.getLogger(__name__)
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
_secret = _key.get_secret_value() if _key else None
# One connection writes plans and ad text; reviews may use a different model.
_writing = make_text_model(settings.text_generation, _secret, settings.gemini_text_model)
_reviewing = (
    make_text_model(settings.text_generation, _secret, settings.gemini_review_model)
    if settings.gemini_review_model else _writing
)
planner = make_planner(settings.text_generation, _writing)
copy_writer = make_copy_writer(settings.text_generation, _writing)
reviewer = make_reviewer(settings.text_generation, _reviewing)
image_model = make_image_model(settings.image_generation, _secret, settings.gemini_image_model)
# Editing a picture by instruction may use a different model; by default it is the same one.
edit_model = (
    make_image_model(settings.image_generation, _secret, settings.gemini_image_edit_model)
    if settings.gemini_image_edit_model else image_model
)
calls = (
    Calls(pool, storage, image_checker, settings.ai_caps, PostgresUsageMeter(pool))
    if pool is not None else None
)
# Paddle sandbox readback for billing events (D52). Without a key, billing events wait in the
# inbox and the sweep keeps them until a key is configured.
_paddle_key = settings.paddle_api_key
paddle = PaddleHttp(_paddle_key.get_secret_value()) if _paddle_key else None
_resend_key = settings.resend_api_key
email_sender = make_email_sender(settings.email_provider,
                                 _resend_key.get_secret_value() if _resend_key else None,
                                 settings.email_from)
_redis: Redis = Redis.from_url(
    settings.redis_url.get_secret_value(), socket_connect_timeout=5, socket_timeout=5
)
wakeups = Wakeups(_redis, settings.queue_prefix)


def require_pool():  # type: ignore[no-untyped-def]
    if pool is None:
        raise RuntimeError("Workers need ADAURA_WORKER_DATABASE_URL.")
    return pool


async def check_image_model() -> bool:
    """Ask the provider whether the pinned image model can be used, once at start. The worker
    keeps running either way: a model that is gone fails each job with a clear reason, and
    this line says why before the first one does."""
    try:
        await image_model.check()
    except ImageModelError as error:
        log.error("image_model_unusable provider=%s model=%s code=%s", image_model.provider,
                  image_model.model, error.code)
        return False
    except Exception as error:  # noqa: BLE001 -- a start-up probe must not stop the worker
        log.warning("image_model_check_failed provider=%s model=%s: %s", image_model.provider,
                    image_model.model, type(error).__name__)
        return False
    return True


async def _open(state: TaskiqState) -> None:
    if pool is not None:
        await pool.open()
    if checkpoints is not None:
        await checkpoints.open()
    if _serving == "interactive" and settings.image_generation != "off":
        await check_image_model()


async def _close(state: TaskiqState) -> None:
    if checkpoints is not None:
        await checkpoints.close()
    if pool is not None:
        await pool.close()
    if _storage is not None:
        await _storage.aclose()
    await email_sender.aclose()
    await _redis.aclose()


for _broker in brokers.values():
    _broker.add_event_handler(TaskiqEvents.WORKER_STARTUP, _open)
    _broker.add_event_handler(TaskiqEvents.WORKER_SHUTDOWN, _close)
