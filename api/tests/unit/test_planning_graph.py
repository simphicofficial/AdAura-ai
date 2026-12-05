"""The planning graph: G1 is an interrupt, decisions come from the store, replays are safe."""

from uuid import UUID, uuid4

import pytest
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

from adaura.workflows.planning import GateOutcome, compile_planning

pytestmark = pytest.mark.anyio
BUSINESS, CAMPAIGN = uuid4(), uuid4()


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


class Fakes:
    def __init__(self) -> None:
        self.plans: dict[UUID, UUID] = {}
        self.calls: list[UUID] = []
        self.outcomes: dict[UUID, GateOutcome] = {}
        self.fail_next = False

    async def generate(self, business: UUID, campaign: UUID, job: UUID) -> UUID:
        assert (business, campaign) == (BUSINESS, CAMPAIGN)
        self.calls.append(job)
        if self.fail_next:
            self.fail_next = False
            raise RuntimeError("model down")
        return self.plans.setdefault(job, uuid4())

    async def decide(self, business: UUID, campaign: UUID, job: UUID) -> GateOutcome:
        return self.outcomes.get(job, "invalid")


def setup() -> tuple[Fakes, object, RunnableConfig]:
    fakes = Fakes()
    graph = compile_planning(fakes.generate, fakes.decide, InMemorySaver())
    return fakes, graph, {"configurable": {"thread_id": str(uuid4())}}


def start(job: UUID) -> dict[str, str]:
    return {"business_id": str(BUSINESS), "campaign_id": str(CAMPAIGN), "job_id": str(job)}


async def test_a_draft_waits_at_g1_and_an_approval_ends_the_thread() -> None:
    fakes, graph, config = setup()
    first = uuid4()
    await graph.ainvoke(start(first), config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ("gate_g1",)
    assert state.values["plan_version_id"] == str(fakes.plans[first])
    assert state.tasks[0].interrupts[0].value["gate"] == "g1"

    approve = uuid4()
    fakes.outcomes[approve] = "approved"
    await graph.ainvoke(Command(resume={"job_id": str(approve)}), config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ()
    assert state.values["outcome"] == "approved"
    assert fakes.calls == [first]


async def test_a_rejection_drafts_again_under_the_rejection_job() -> None:
    fakes, graph, config = setup()
    await graph.ainvoke(start(uuid4()), config)  # type: ignore[attr-defined]
    reject = uuid4()
    fakes.outcomes[reject] = "regenerate"
    await graph.ainvoke(Command(resume={"job_id": str(reject)}), config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ("gate_g1",)
    assert state.values["plan_job_id"] == str(reject)
    assert state.values["plan_version_id"] == str(fakes.plans[reject])


@pytest.mark.parametrize("resume", [{"job_id": "not-a-uuid"}, {}, {"job_id": str(uuid4())}])
async def test_an_unusable_resume_waits_at_the_gate_again(resume: dict[str, str]) -> None:
    fakes, graph, config = setup()
    first = uuid4()
    await graph.ainvoke(start(first), config)  # type: ignore[attr-defined]
    await graph.ainvoke(Command(resume=resume), config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ("gate_g1",)
    assert state.values["plan_version_id"] == str(fakes.plans[first])
    assert fakes.calls == [first]


async def test_a_failed_draft_resumes_from_the_last_checkpoint() -> None:
    fakes, graph, config = setup()
    first = uuid4()
    fakes.fail_next = True
    with pytest.raises(RuntimeError):
        await graph.ainvoke(start(first), config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ("plan_brief",)

    retry = uuid4()
    await graph.aupdate_state(config, {"job_id": str(retry)})  # type: ignore[attr-defined]
    await graph.ainvoke(None, config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ("gate_g1",)
    assert state.values["plan_job_id"] == str(retry)


async def test_a_thread_reset_to_the_gate_accepts_the_next_decision() -> None:
    """After a redraft fails for good, the worker puts the thread back at G1."""
    fakes, graph, config = setup()
    first = uuid4()
    await graph.ainvoke(start(first), config)  # type: ignore[attr-defined]
    reject = uuid4()
    fakes.outcomes[reject] = "regenerate"
    fakes.fail_next = True
    with pytest.raises(RuntimeError):
        await graph.ainvoke(Command(resume={"job_id": str(reject)}), config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ("plan_brief",)

    await graph.aupdate_state(  # type: ignore[attr-defined]
        config, {"plan_version_id": str(fakes.plans[first]), "outcome": ""},
        as_node="plan_brief")
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ("gate_g1",)

    approve = uuid4()
    fakes.outcomes[approve] = "approved"
    await graph.ainvoke(Command(resume={"job_id": str(approve)}), config)  # type: ignore[attr-defined]
    state = await graph.aget_state(config)  # type: ignore[attr-defined]
    assert state.next == ()
    assert state.values["outcome"] == "approved"
    assert fakes.calls == [first, reject]
