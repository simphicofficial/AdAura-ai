"""Tasks on the interactive pool. Imported by ``adaura.workers.run interactive``."""

from typing import Any
from uuid import UUID

from adaura.adapters.ai_usage import PostgresUsageMeter
from adaura.adapters.assets import VALIDATE_TASK
from adaura.adapters.brand_context import PostgresBrandContextReader
from adaura.adapters.checkpointer import postgres_checkpointer
from adaura.adapters.fittings import FITTING_TASK
from adaura.adapters.generations import OVERLAY_TASK, SET_TASK
from adaura.adapters.models import MODEL_TASK
from adaura.adapters.planning import ADVANCE_TASK
from adaura.workers import assets
from adaura.workers.brokers import interactive, settings
from adaura.workers.creative import CreativeRuntime
from adaura.workers.generation import GenerationRuntime
from adaura.workers.planning import PlanningRuntime
from adaura.workers.resources import (
    checkpoints,
    copy_writer,
    image_checker,
    image_model,
    planner,
    pool,
    require_pool,
    storage,
    wakeups,
)
from adaura.workflows.smoke import compile_smoke

workflow = compile_smoke(pool)
planning = (
    PlanningRuntime(pool, planner, PostgresBrandContextReader(pool),
                    postgres_checkpointer(checkpoints), meter=PostgresUsageMeter(pool))
    if pool is not None and checkpoints is not None else None
)
creative = (
    CreativeRuntime(pool, image_model, storage, image_checker, settings.ai_caps,
                    PostgresUsageMeter(pool))
    if pool is not None else None
)

generation = (
    GenerationRuntime(pool, image_model, copy_writer, storage, image_checker, settings.ai_caps,
                      PostgresUsageMeter(pool), postgres_checkpointer(checkpoints),
                      slot_concurrency=settings.creative_slot_concurrency)
    if pool is not None and checkpoints is not None else None
)


def _generation() -> GenerationRuntime:
    if generation is None:
        raise RuntimeError("Generation workers need ADAURA_WORKER_DATABASE_URL.")
    return generation


def _creative() -> CreativeRuntime:
    if creative is None:
        raise RuntimeError("Creative workers need ADAURA_WORKER_DATABASE_URL.")
    return creative


@interactive.task(task_name="adaura.foundation.smoke")
async def run_smoke(operation_id: str, persist: bool) -> str:
    state = await workflow.ainvoke({"operation_id": operation_id, "persist": persist})
    return str(state["operation_id"])


@interactive.task(task_name=ADVANCE_TASK)
async def advance_planning(business_id: str, job_id: str, campaign_id: str,
                           charged: bool = False, from_stage: str | None = None,
                           request: dict[str, Any] | None = None,
                           approval_id: str | None = None) -> str:
    """The job row is the source of truth; the message only names it."""
    if planning is None:
        raise RuntimeError("Planning workers need ADAURA_WORKER_DATABASE_URL.")
    return await planning.advance(UUID(business_id), UUID(job_id), wakeups)


@interactive.task(task_name=VALIDATE_TASK)
async def validate_upload(business_id: str, job_id: str, asset_id: str) -> str:
    return await assets.validate_upload(
        require_pool(), storage, image_checker, UUID(business_id), UUID(job_id),
        UUID(asset_id), wakeups,
    )


@interactive.task(task_name=MODEL_TASK)
async def generate_model(business_id: str, job_id: str, model_id: str) -> str:
    return await _creative().generate_model(UUID(business_id), UUID(job_id), UUID(model_id),
                                            wakeups)


@interactive.task(task_name=FITTING_TASK)
async def generate_fitting(business_id: str, job_id: str, fitting_id: str) -> str:
    return await _creative().generate_fitting(UUID(business_id), UUID(job_id),
                                              UUID(fitting_id), wakeups)


@interactive.task(task_name=SET_TASK)
async def generate_set(business_id: str, job_id: str, set_id: str) -> str:
    return await _generation().generate_set(UUID(business_id), UUID(job_id), UUID(set_id),
                                            wakeups)


@interactive.task(task_name=OVERLAY_TASK)
async def render_overlay(business_id: str, job_id: str, item_id: str | None = None,
                         version_id: str | None = None,
                         overlay: dict[str, Any] | None = None) -> str:
    """The job row names the slot and the overlay; the message only names the job."""
    return await _generation().render_overlay(UUID(business_id), UUID(job_id), wakeups)
