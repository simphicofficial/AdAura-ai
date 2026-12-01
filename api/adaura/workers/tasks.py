from taskiq import TaskiqEvents, TaskiqState

from adaura.adapters.postgres import database_pool
from adaura.workers.brokers import interactive, settings
from adaura.workflows.smoke import compile_smoke

url = settings.worker_database_url
pool = database_pool(url.get_secret_value()) if url else None
workflow = compile_smoke(pool)


@interactive.on_event(TaskiqEvents.WORKER_STARTUP)
async def open_pool(state: TaskiqState) -> None:
    if pool is not None:
        await pool.open()


@interactive.on_event(TaskiqEvents.WORKER_SHUTDOWN)
async def close_pool(state: TaskiqState) -> None:
    if pool is not None:
        await pool.close()


@interactive.task(task_name="adaura.foundation.smoke")
async def run_smoke(operation_id: str, persist: bool) -> str:
    state = await workflow.ainvoke({"operation_id": operation_id, "persist": persist})
    return str(state["operation_id"])
