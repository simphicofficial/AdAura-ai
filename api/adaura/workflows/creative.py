"""The creative generation graph, version 1 (FR-041, FR-043 to FR-061; D36).

    prepare -> visual_slot (one per pending slot, in parallel) -> join -> END
            -> copy_branch (when text is missing)              ->

One thread per generation job. The state holds IDs only. ``prepare`` decides which slots this
run works on and whether it may work at all; a refusal goes straight to ``join``. Every branch
is idempotent per slot: it first looks for what an earlier attempt delivered. A branch that
fails holds its error until the branches beside it are done, because LangGraph cancels the
rest of a step as soon as one branch raises, and a cancelled branch throws away a model call
that was already under way. The branches that finished keep their results, and continuing the
thread runs only the ones that did not. ``join`` only marks the end; the worker closes the
set, its charges and the job in one transaction afterwards.
"""

import asyncio
import operator
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Annotated, Any
from uuid import UUID

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Send
from typing_extensions import TypedDict

JOINED = "joined"


@dataclass(frozen=True)
class Prepared:
    """What a run works on. ``refused`` is the reason nothing may be generated."""

    visual_slots: tuple[int, ...] = ()
    copy: bool = False
    refused: str | None = None


Prepare = Callable[[UUID, UUID, UUID], Awaitable[Prepared]]
VisualSlot = Callable[[UUID, UUID, UUID, int], Awaitable[None]]
CopyBranch = Callable[[UUID, UUID, UUID], Awaitable[None]]


class CreativeState(TypedDict, total=False):
    business_id: str
    set_id: str
    job_id: str
    visual_slots: list[int]
    copy: bool
    refused: str
    # One entry per branch that finished, merged across the parallel branches.
    finished: Annotated[list[str], operator.add]
    outcome: str


class BranchState(TypedDict, total=False):
    business_id: str
    set_id: str
    job_id: str
    slot: int


class _Step:
    """The branches of one job that are running now, and how many of them are holding an
    error back until the others are done."""

    def __init__(self) -> None:
        self.running = 0
        self.holding = 0
        self.changed = asyncio.Condition()

    async def hold(self) -> None:
        # Let branches created in the same step start before counting them.
        await asyncio.sleep(0)
        async with self.changed:
            self.holding += 1
            self.changed.notify_all()
            try:
                await self.changed.wait_for(lambda: self.holding >= self.running)
            finally:
                self.holding -= 1

    async def leave(self) -> None:
        async with self.changed:
            self.running -= 1
            self.changed.notify_all()


def _ids(state: Any) -> tuple[UUID, UUID, UUID]:
    return UUID(state["business_id"]), UUID(state["set_id"]), UUID(state["job_id"])


def compile_creative(prepare: Prepare, visual_slot: VisualSlot, copy_branch: CopyBranch,
                     checkpointer: Any) -> CompiledStateGraph:
    async def prepare_node(state: CreativeState) -> CreativeState:
        prepared = await prepare(*_ids(state))
        return {"visual_slots": list(prepared.visual_slots), "copy": prepared.copy,
                "refused": prepared.refused or "", "outcome": ""}

    def fan_out(state: CreativeState) -> list[Send] | str:
        if state.get("refused"):
            return "join"
        ids = {"business_id": state["business_id"], "set_id": state["set_id"],
               "job_id": state["job_id"]}
        branches = [Send("visual_slot", {**ids, "slot": slot})
                    for slot in state.get("visual_slots", [])]
        if state.get("copy"):
            branches.append(Send("copy_branch", ids))
        return branches or "join"

    steps: dict[str, _Step] = {}

    async def branch(state: BranchState, work: Awaitable[None]) -> None:
        job = state["job_id"]
        step = steps.setdefault(job, _Step())
        step.running += 1
        try:
            try:
                await work
            except Exception:
                await step.hold()
                raise
        finally:
            await asyncio.shield(step.leave())
            if step.running == 0:
                steps.pop(job, None)

    async def visual_node(state: BranchState) -> CreativeState:
        await branch(state, visual_slot(*_ids(state), int(state["slot"])))
        return {"finished": [f"visual:{state['slot']}"]}

    async def copy_node(state: BranchState) -> CreativeState:
        await branch(state, copy_branch(*_ids(state)))
        return {"finished": ["copy"]}

    def join(state: CreativeState) -> CreativeState:
        return {"outcome": JOINED}

    graph = StateGraph(CreativeState)
    graph.add_node("prepare", prepare_node)
    graph.add_node("visual_slot", visual_node)
    graph.add_node("copy_branch", copy_node)
    graph.add_node("join", join)
    graph.add_edge(START, "prepare")
    graph.add_conditional_edges("prepare", fan_out, ["visual_slot", "copy_branch", "join"])
    graph.add_edge("visual_slot", "join")
    graph.add_edge("copy_branch", "join")
    graph.add_edge("join", END)
    return graph.compile(checkpointer=checkpointer)
