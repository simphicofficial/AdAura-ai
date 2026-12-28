"""Per-process worker resources: a database pool, the models of each kind of work
with their backups, private file storage, the image checker and one Redis client
for event wakeups. The interactive worker also opens a checkpoint pool for LangGraph threads.

``calls`` is the one copy of the model, storage and metering calls. The interactive pool
uses it for set generation and studio actions, the batch pool for reviews.

Each worker process listens on a single pool. Startup and shutdown hooks are registered on all
brokers, and only the listening broker fires them, so the pool opens exactly once. Pool sizes
come from settings and together stay inside the connection budget (``settings.py``).
"""

import logging
from collections.abc import Callable
from functools import cache

from redis.asyncio import Redis
from taskiq import TaskiqEvents, TaskiqState

from adaura.adapters.ai.copy import make_copy_writer
from adaura.adapters.ai.image import ImageModel, make_image_model
from adaura.adapters.ai.planner import make_planner
from adaura.adapters.ai.provider_errors import ModelCallError
from adaura.adapters.ai.reviewer import make_reviewer
from adaura.adapters.ai.text import TextModel, make_text_model
from adaura.adapters.ai_usage import PostgresUsageMeter
from adaura.adapters.checkpointer import checkpoint_pool
from adaura.adapters.email import make_email_sender
from adaura.adapters.events import Wakeups
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.paddle import PaddleHttp
from adaura.adapters.postgres import database_pool
from adaura.adapters.storage import ObjectStore, UnavailableStorage, make_storage
from adaura.domain.ai_models import PICTURE_JOBS, AiJob, Choice
from adaura.workers import process
from adaura.workers.backups import Availability, Lineup, Named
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
# Each AI job has its own model and backups (D58); jobs that chose the same one share its
# connection. Settings refused a missing key already, so an empty one is never sent.
_key = settings.gemini_api_key
_gemini_key = _key.get_secret_value() if _key else ""


@cache
def _text(choice: Choice) -> TextModel | None:
    return make_text_model(choice, _gemini_key)


@cache
def _pictures(choice: Choice) -> ImageModel:
    return make_image_model(choice, _gemini_key)


_availability = Availability()


def _lineup[M: Named](job: AiJob, make: Callable[[Choice], M]) -> Lineup[M]:
    first, *backups = (make(choice) for choice in settings.ai_choices(job))
    return Lineup(first, *backups, availability=_availability)


planners = _lineup(AiJob.PLAN, lambda choice: make_planner(choice.provider, _text(choice)))
copy_writers = _lineup(AiJob.COPY,
                       lambda choice: make_copy_writer(choice.provider, _text(choice)))
reviewers = _lineup(AiJob.REVIEW, lambda choice: make_reviewer(choice.provider, _text(choice)))
image_models = {job: _lineup(job, _pictures) for job in PICTURE_JOBS}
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


async def check_model(model: TextModel | ImageModel) -> bool:
    """Ask the provider whether a chosen model can be used, once at start. The worker keeps
    running either way: a model that is gone fails each job with a clear reason, and this line
    says why before the first one does. For a backup it is the only sign: nobody notices that
    it is gone until the day it is needed."""
    try:
        await model.check()
    except ModelCallError as error:
        log.error("ai_model_unusable provider=%s model=%s code=%s", model.provider,
                  model.model, error.code)
        return False
    except Exception as error:  # noqa: BLE001 -- a start-up probe must not stop the worker
        log.warning("ai_model_check_failed provider=%s model=%s: %s", model.provider,
                    model.model, type(error).__name__)
        return False
    return True


def chosen_models(process_name: str) -> list[TextModel | ImageModel]:
    """Each real model this process calls, backups too, once. Reviews run on the batch pool and
    everything else on the interactive one."""
    jobs = {"batch": (AiJob.REVIEW,),
            "interactive": tuple(job for job in AiJob if job is not AiJob.REVIEW)}
    chosen = {choice.model.key: choice for job in jobs.get(process_name, ())
              for choice in settings.ai_choices(job) if choice.model is not None}
    made = [_text(choice) if choice.model and choice.model.makes == "text" else _pictures(choice)
            for _, choice in sorted(chosen.items())]
    return [model for model in made if model is not None]


async def _open(state: TaskiqState) -> None:
    if pool is not None:
        await pool.open()
    if checkpoints is not None:
        await checkpoints.open()
    for model in chosen_models(_serving):
        await check_model(model)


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
