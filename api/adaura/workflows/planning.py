"""The campaign planning graph, version 1 (FR-025–031, AGENT-WORKFLOW G1).

    plan_brief -> gate_g1 -> awaiting_creative_input -> END
                     |  ^
                     |  +-- a decision that no longer fits the latest plan waits again
                     +----- rejected, or a new draft asked for -> plan_brief

The state holds IDs only. ``plan_brief`` drafts through ``generate``, which is idempotent per
job, so a replay after a crash reuses the stored version. The gate only interrupts; when the
thread resumes it is told a job ID and asks ``decide``, which reloads the job and the approval
from Postgres. Nothing in the resume value is trusted beyond that ID.
"""

from collections.abc import Awaitable, Callable
from typing import Any, Literal
from uuid import UUID

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import interrupt
from typing_extensions import TypedDict

GateOutcome = Literal["approved", "regenerate", "invalid"]
Generate = Callable[[UUID, UUID, UUID], Awaitable[UUID]]
Decide = Callable[[UUID, UUID, UUID], Awaitable[GateOutcome]]


class PlanningState(TypedDict, total=False):
    business_id: str
    campaign_id: str
    job_id: str  # the job driving the thread now
    plan_version_id: str
    plan_job_id: str  # the job that drafted plan_version_id
    outcome: str


def _ids(state: PlanningState) -> tuple[UUID, UUID, UUID]:
    return UUID(state["business_id"]), UUID(state["campaign_id"]), UUID(state["job_id"])


def compile_planning(generate: Generate, decide: Decide, checkpointer: Any) -> CompiledStateGraph:
    async def plan_brief(state: PlanningState) -> PlanningState:
        version = await generate(*_ids(state))
        return {"plan_version_id": str(version), "plan_job_id": state["job_id"], "outcome": ""}

    async def gate_g1(state: PlanningState) -> PlanningState:
        resumed = interrupt({"gate": "g1", "plan_version_id": state.get("plan_version_id")})
        try:
            job_id = UUID(str(resumed["job_id"]))
        except (KeyError, TypeError, ValueError):
            return {"outcome": "invalid"}
        business_id, campaign_id, _ = _ids(state)
        outcome = await decide(business_id, campaign_id, job_id)
        return {"job_id": str(job_id), "outcome": outcome}

    def after_gate(state: PlanningState) -> Literal["awaiting_creative_input", "plan_brief",
                                                    "gate_g1"]:
        outcome = state.get("outcome")
        if outcome == "approved":
            return "awaiting_creative_input"
        if outcome == "regenerate":
            return "plan_brief"
        return "gate_g1"

    def awaiting_creative_input(state: PlanningState) -> PlanningState:
        return {}

    graph = StateGraph(PlanningState)
    graph.add_node("plan_brief", plan_brief)
    graph.add_node("gate_g1", gate_g1)
    graph.add_node("awaiting_creative_input", awaiting_creative_input)
    graph.add_edge(START, "plan_brief")
    graph.add_edge("plan_brief", "gate_g1")
    graph.add_conditional_edges("gate_g1", after_gate)
    graph.add_edge("awaiting_creative_input", END)
    return graph.compile(checkpointer=checkpointer)
