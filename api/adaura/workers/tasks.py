"""Tasks on the interactive pool. Imported by ``adaura.workers.run interactive``."""

from adaura.workers.brokers import interactive
from adaura.workers.resources import pool
from adaura.workflows.smoke import compile_smoke

workflow = compile_smoke(pool)


@interactive.task(task_name="adaura.foundation.smoke")
async def run_smoke(operation_id: str, persist: bool) -> str:
    state = await workflow.ainvoke({"operation_id": operation_id, "persist": persist})
    return str(state["operation_id"])
