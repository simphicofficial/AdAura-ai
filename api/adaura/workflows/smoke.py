"""Exercise the graph runtime and optionally persist a replay-safe smoke receipt."""

from typing import Literal
from uuid import UUID

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from psycopg_pool import AsyncConnectionPool
from typing_extensions import TypedDict


class SmokeState(TypedDict):
    operation_id: str
    persist: bool


def compile_smoke(pool: AsyncConnectionPool | None) -> CompiledStateGraph:
    def validate_reference(state: SmokeState) -> dict[str, str]:
        return {"operation_id": str(UUID(state["operation_id"]))}

    def next_step(state: SmokeState) -> Literal["record_completion", "__end__"]:
        return "record_completion" if state["persist"] else "__end__"

    async def record_completion(state: SmokeState) -> dict[str, str]:
        if pool is None:
            raise RuntimeError("Set ADAURA_WORKER_DATABASE_URL to persist smoke results.")
        async with pool.connection() as connection:
            await connection.execute(
                """insert into adaura_internal.smoke_results (operation_id) values (%s)
                   on conflict (operation_id) do nothing""",
                (UUID(state["operation_id"]),),
            )
        return {}

    graph = StateGraph(SmokeState)
    graph.add_node("validate_reference", validate_reference)
    graph.add_node("record_completion", record_completion)
    graph.add_edge(START, "validate_reference")
    graph.add_conditional_edges("validate_reference", next_step)
    graph.add_edge("record_completion", END)
    return graph.compile()
