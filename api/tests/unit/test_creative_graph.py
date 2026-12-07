"""The creative graph (D36): slots run side by side, a refusal skips them, and a thread that
stopped mid-step continues with only the branches that did not finish."""

from typing import Any
from uuid import UUID, uuid4

import pytest
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver

from adaura.workflows.creative import JOINED, Prepared, compile_creative

pytestmark = pytest.mark.anyio
BUSINESS, SET, JOB = uuid4(), uuid4(), uuid4()
START = {"business_id": str(BUSINESS), "set_id": str(SET), "job_id": str(JOB)}


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


class Fakes:
    def __init__(self, prepared: Prepared) -> None:
        self.prepared = prepared
        self.prepares = 0
        self.visuals: list[int] = []
        self.copies = 0
        self.failing: set[int | str] = set()

    async def prepare(self, business: UUID, set_id: UUID, job: UUID) -> Prepared:
        assert (business, set_id, job) == (BUSINESS, SET, JOB)
        self.prepares += 1
        return self.prepared

    async def visual(self, business: UUID, set_id: UUID, job: UUID, slot: int) -> None:
        assert (business, set_id, job) == (BUSINESS, SET, JOB)
        self.visuals.append(slot)
        if slot in self.failing:
            raise RuntimeError(f"slot {slot} down")

    async def copy(self, business: UUID, set_id: UUID, job: UUID) -> None:
        self.copies += 1
        if "copy" in self.failing:
            raise RuntimeError("copy down")


def setup(prepared: Prepared) -> tuple[Fakes, Any, RunnableConfig]:
    fakes = Fakes(prepared)
    graph = compile_creative(fakes.prepare, fakes.visual, fakes.copy, InMemorySaver())
    return fakes, graph, {"configurable": {"thread_id": str(uuid4())}}


async def test_every_pending_slot_and_the_text_run_once() -> None:
    fakes, graph, config = setup(Prepared((1, 2, 3, 4), True))
    result = await graph.ainvoke(START, config)
    assert result["outcome"] == JOINED and result["refused"] == ""
    assert sorted(fakes.visuals) == [1, 2, 3, 4] and fakes.copies == 1
    assert sorted(result["finished"]) == ["copy", "visual:1", "visual:2", "visual:3", "visual:4"]
    assert (await graph.aget_state(config)).next == ()


async def test_a_retry_runs_only_the_slots_it_was_given() -> None:
    fakes, graph, config = setup(Prepared((2, 5), False))
    result = await graph.ainvoke(START, config)
    assert sorted(fakes.visuals) == [2, 5] and fakes.copies == 0
    assert sorted(result["finished"]) == ["visual:2", "visual:5"]


async def test_text_alone_can_be_retried() -> None:
    fakes, graph, config = setup(Prepared((), True))
    result = await graph.ainvoke(START, config)
    assert fakes.visuals == [] and fakes.copies == 1 and result["finished"] == ["copy"]


async def test_a_refusal_generates_nothing_and_is_reported() -> None:
    fakes, graph, config = setup(Prepared((1, 2, 3), True, refused="read_only"))
    result = await graph.ainvoke(START, config)
    assert result["refused"] == "read_only" and result["outcome"] == JOINED
    assert fakes.visuals == [] and fakes.copies == 0 and result.get("finished", []) == []


async def test_nothing_pending_goes_straight_to_the_end() -> None:
    fakes, graph, config = setup(Prepared())
    result = await graph.ainvoke(START, config)
    assert result["outcome"] == JOINED and fakes.visuals == [] and fakes.copies == 0


async def test_a_failed_branch_is_the_only_one_that_runs_again() -> None:
    fakes, graph, config = setup(Prepared((1, 2, 3), True))
    fakes.failing = {2}
    with pytest.raises(RuntimeError, match="slot 2 down"):
        await graph.ainvoke(START, config)
    state = await graph.aget_state(config)
    assert state.next == ("visual_slot",) and state.values.get("outcome") != JOINED
    assert sorted(fakes.visuals) == [1, 2, 3] and fakes.copies == 1

    fakes.failing = set()
    result = await graph.ainvoke(None, config)
    assert result["outcome"] == JOINED
    # Slots 1 and 3 and the text were not called again; prepare did not run again either.
    assert sorted(fakes.visuals) == [1, 2, 2, 3] and fakes.copies == 1 and fakes.prepares == 1
    assert sorted(result["finished"]) == ["copy", "visual:1", "visual:2", "visual:3"]
    assert (await graph.aget_state(config)).next == ()


async def test_two_failed_branches_both_run_again_and_nothing_else() -> None:
    fakes, graph, config = setup(Prepared((1, 2), True))
    fakes.failing = {1, "copy"}
    with pytest.raises(RuntimeError):
        await graph.ainvoke(START, config)
    fakes.failing = {"copy"}
    with pytest.raises(RuntimeError, match="copy down"):
        await graph.ainvoke(None, config)
    fakes.failing = set()
    await graph.ainvoke(None, config)
    assert sorted(fakes.visuals) == [1, 1, 2] and fakes.copies == 3


async def test_threads_do_not_share_state() -> None:
    fakes, graph, config = setup(Prepared((1,), False))
    await graph.ainvoke(START, config)
    other: RunnableConfig = {"configurable": {"thread_id": str(uuid4())}}
    assert (await graph.aget_state(other)).values == {}
    await graph.ainvoke(START, other)
    assert fakes.visuals == [1, 1] and fakes.prepares == 2


async def test_a_failing_branch_waits_for_the_branches_beside_it() -> None:
    """LangGraph cancels the rest of a step when one branch raises. A slot that fails at once
    must not cut off a model call another slot already started."""
    import asyncio

    fakes, graph, config = setup(Prepared((1, 2, 3), True))
    finished: list[int] = []

    async def visual(business: UUID, set_id: UUID, job: UUID, slot: int) -> None:
        if slot == 2:
            raise RuntimeError("slot 2 down")
        await asyncio.sleep(0.05)
        finished.append(slot)

    graph = compile_creative(fakes.prepare, visual, fakes.copy, InMemorySaver())
    with pytest.raises(RuntimeError, match="slot 2 down"):
        await graph.ainvoke(START, config)
    assert sorted(finished) == [1, 3] and fakes.copies == 1
    # Continuing runs the failed branch only.
    finished.clear()

    async def working(business: UUID, set_id: UUID, job: UUID, slot: int) -> None:
        finished.append(slot)

    again = compile_creative(fakes.prepare, working, fakes.copy, graph.checkpointer)
    result = await again.ainvoke(None, config)
    assert finished == [2] and fakes.copies == 1 and result["outcome"] == JOINED


async def test_every_branch_failing_still_ends_the_step() -> None:
    fakes, graph, config = setup(Prepared((1, 2), True))
    fakes.failing = {1, 2, "copy"}
    with pytest.raises(RuntimeError):
        await graph.ainvoke(START, config)
    assert sorted(fakes.visuals) == [1, 2] and fakes.copies == 1
