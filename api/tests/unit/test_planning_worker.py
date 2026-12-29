"""Planning jobs end to end on an in-memory world: charge, stage and thread per outcome.

The database helpers are replaced with a small world; the graph runs for real on an in-memory
checkpointer. Postgres behaviour (RLS, triggers, the ledger) is covered by the cloud suite.
"""

import contextlib
from collections.abc import AsyncIterator
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from langgraph.checkpoint.memory import InMemorySaver

from adaura.adapters.ai.planner import FixturePlanner, PlannerError, PlannerResult
from adaura.adapters.credits import Reservation
from adaura.adapters.occasions import Calendar
from adaura.adapters.planning import (
    KIND_GENERATE,
    KIND_RESUME,
    Approval,
    CampaignFacts,
    PlanningJob,
    PlanVersion,
    WorkflowRun,
    credit_key,
)
from adaura.domain.brand.context import BrandContext
from adaura.domain.campaigns.jobs import FailureClass, JobFailure
from adaura.domain.planning.occasions import DEFAULT_SETTINGS
from adaura.domain.planning.plans import Brief, PlanningInput, PlanRequest, fingerprint
from adaura.workers import planning as worker
from adaura.workers.backups import Lineup

pytestmark = pytest.mark.anyio
BUSINESS, CAMPAIGN = uuid4(), uuid4()
NOW = datetime(2026, 12, 5, 9, tzinfo=UTC)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@dataclass
class World:
    stage: str = "planning"
    jobs: dict[UUID, PlanningJob] = field(default_factory=dict)
    plans: list[PlanVersion] = field(default_factory=list)
    approvals: dict[UUID, Approval] = field(default_factory=dict)
    settled: list[tuple[UUID, int]] = field(default_factory=list)
    holds: dict[str, UUID] = field(default_factory=dict)
    run_status: str = "running"
    outcomes: list[tuple[str, str, str | None]] = field(default_factory=list)
    attempt: int = 1
    campaign_exists: bool = True
    # What the campaign's brief says now (D63).
    wishes: PlanRequest = field(default_factory=PlanRequest)

    def job(self, kind: str, charged: bool, from_stage: str = "brief",
            approval: UUID | None = None, request: dict[str, Any] | None = None) -> UUID:
        job_id = uuid4()
        self.jobs[job_id] = PlanningJob(job_id, kind, CAMPAIGN, charged, request or {}, approval,
                                        from_stage)
        if charged:
            self.holds[credit_key(job_id)] = uuid4()
        return job_id

    def decide(self, decision: str, feedback: str | None = None) -> UUID:
        latest = self.plans[-1]
        approval = Approval(uuid4(), CAMPAIGN, "g1", latest.id, latest.version,
                            latest.fingerprint, decision, feedback,  # type: ignore[arg-type]
                            uuid4(), "owner", NOW, None)
        self.approvals[approval.id] = approval
        self.stage = "creative_input" if decision == "approved" else "planning"
        return self.job(KIND_RESUME, decision == "rejected", "plan_review", approval.id)


class Ctx:
    def __init__(self, world: World) -> None:
        self.world = world
        self.claim = type("Claim", (), {"attempt": world.attempt})()
        self.outcome: str | None = None

    @contextlib.asynccontextmanager
    async def transaction(self) -> AsyncIterator[None]:
        yield None

    async def succeed(self, conn: None, message: str | None = None) -> None:
        self.outcome = "succeeded"
        self.world.outcomes.append(("succeeded", message or "", None))

    async def fail(self, conn: None, message: str, code: str) -> None:
        self.outcome = "failed"
        self.world.outcomes.append(("failed", message, code))


class FlakyPlanner:
    provider, model = "fixture", "flaky-planner"

    def __init__(self, failures: list[Exception] | None = None) -> None:
        self.failures = failures or []
        self.seen: list[PlanningInput] = []

    async def plan(self, inputs: PlanningInput) -> PlannerResult:
        self.seen.append(inputs)
        if self.failures:
            raise self.failures.pop(0)
        return await FixturePlanner().plan(inputs)


class Brand:
    async def load(self, business_id: UUID, version: int | None = None) -> BrandContext:
        return BrandContext(str(business_id), version or 0,
                            {"brand_name": "Noor", "monthly_budget": 30000})


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch) -> World:
    w = World()
    run = WorkflowRun(uuid4(), str(uuid4()))

    @contextlib.asynccontextmanager
    async def transaction(pool: Any, business_id: UUID) -> AsyncIterator[None]:
        assert business_id == BUSINESS
        yield None

    async def run_durable(pool: Any, business_id: UUID, job_id: UUID, task: str, policy: Any,
                          body: Any, wakeups: Any = None) -> str:
        ctx = Ctx(w)
        try:
            await body(ctx)
        except JobFailure:
            return "retrying"
        return ctx.outcome or "succeeded"

    async def insert_generated(conn: None, business_id: UUID, campaign_id: UUID, job_id: UUID,
                               brief: Brief, model: str, prompt_version: str,
                               refs: dict[str, Any]) -> UUID:
        plan = PlanVersion(uuid4(), campaign_id, len(w.plans) + 1, "generated", brief,
                           fingerprint(brief), model, prompt_version, refs, job_id, None, NOW)
        w.plans.append(plan)
        return plan.id

    async def set_stage(conn: None, campaign_id: UUID, stage: str,
                        only_from: str | None = None) -> bool:
        if only_from is None or w.stage == only_from:
            w.stage = stage
            return True
        return False

    async def reserve(conn: None, key: str, operation: str) -> Reservation | None:
        hold = w.holds.get(key)
        return Reservation(hold, key, 1, 1, 0, "held") if hold else None

    async def settle(conn: None, reservation_id: UUID, charge: int) -> None:
        w.settled.append((reservation_id, charge))

    async def set_run_status(conn: None, run_id: UUID, status: str) -> None:
        w.run_status = status

    facts = CampaignFacts("Winter", "sales", "Shawl", "Soft", "product_only", 2, "planning")
    patches: dict[str, Any] = {
        "business_transaction": transaction,
        "run_durable": run_durable,
        "insert_generated": insert_generated,
        "set_stage": set_stage,
        "reserve_credits": reserve,
        "settle_credits": settle,
        "set_run_status": set_run_status,
        "load_planning_job": lambda conn, job_id: _async(w.jobs.get(job_id)),
        "load_campaign_facts": lambda conn, cid: _async(
            replace(facts, wishes=w.wishes) if w.campaign_exists else None),
        "workflow_run": lambda conn, b, c: _async(run),
        "latest_plan": lambda conn, cid: _async(w.plans[-1] if w.plans else None),
        "plan_for_job": lambda conn, job_id: _async(
            next((p.id for p in w.plans if p.job_id == job_id), None)),
        "load_approval": lambda conn, approval_id: _async(w.approvals.get(approval_id)),
        "load_settings": lambda conn: _async(DEFAULT_SETTINGS),
        "load_calendar": lambda conn, start, end: _async(Calendar(DEFAULT_SETTINGS, [], [], [])),
    }
    for name, value in patches.items():
        monkeypatch.setattr(worker, name, value)
    return w


async def _async(value: Any) -> Any:
    return value


def runtime(planner: Any) -> worker.PlanningRuntime:
    return worker.PlanningRuntime(None, Lineup(planner), Brand(), InMemorySaver(),  # type: ignore[arg-type]
                                  clock=lambda: NOW)


async def test_a_draft_charges_one_credit_and_waits_for_review(world: World) -> None:
    planner = FlakyPlanner()
    job = world.job(KIND_GENERATE, True, request={"budget_minor": 70_000})
    assert await runtime(planner).advance(BUSINESS, job) == "succeeded"
    assert world.stage == "plan_review" and world.run_status == "waiting_for_decision"
    assert world.settled == [(world.holds[credit_key(job)], 1)]
    assert world.outcomes == [("succeeded", worker.READY, None)]
    [plan] = world.plans
    assert plan.job_id == job and plan.brief.budget.amount_minor == 70_000
    assert plan.input_refs["brand_version"] == 2
    assert planner.seen[0].today == date(2026, 12, 5)


async def test_a_repeated_draft_job_reuses_its_plan(world: World) -> None:
    planner = FlakyPlanner()
    rt = runtime(planner)
    job = world.job(KIND_GENERATE, True)
    await rt.advance(BUSINESS, job)
    assert await rt.generate(BUSINESS, CAMPAIGN, job) == world.plans[0].id
    assert len(planner.seen) == 1


async def test_an_approval_completes_the_thread_without_a_charge(world: World) -> None:
    rt = runtime(FlakyPlanner())
    await rt.advance(BUSINESS, world.job(KIND_GENERATE, True))
    approve = world.decide("approved")
    assert await rt.advance(BUSINESS, approve) == "succeeded"
    assert world.run_status == "completed" and world.stage == "creative_input"
    assert len(world.settled) == 1
    assert world.outcomes[-1] == ("succeeded", worker.APPROVED, None)


async def test_a_rejection_redrafts_with_the_feedback(world: World) -> None:
    planner = FlakyPlanner()
    rt = runtime(planner)
    await rt.advance(BUSINESS, world.job(KIND_GENERATE, True))
    reject = world.decide("rejected", "Start later.")
    await rt.advance(BUSINESS, reject)
    assert [p.version for p in world.plans] == [1, 2]
    assert world.plans[1].job_id == reject
    assert planner.seen[1].feedback == "Start later."
    assert planner.seen[1].previous == world.plans[0].brief
    assert world.settled[-1] == (world.holds[credit_key(reject)], 1)
    assert world.stage == "plan_review"


async def test_a_draft_follows_the_request_and_then_what_the_brief_says_now(
        world: World) -> None:
    planner = FlakyPlanner()
    rt = runtime(planner)
    world.wishes = PlanRequest(days=21, audience="Students")
    await rt.advance(BUSINESS, world.job(KIND_GENERATE, True, request={"days": 10}))
    first = planner.seen[0].request
    assert (first.days, first.audience) == (10, "Students")
    # The brief was changed before a new draft was asked for: the new numbers are used, and
    # what it no longer says is taken from the earlier request.
    world.wishes = PlanRequest(days=30)
    await rt.advance(BUSINESS, world.decide("rejected", "Run it longer."))
    second = planner.seen[1].request
    assert (second.days, second.audience) == (30, "Students")
    assert world.plans[-1].brief.days == 30


async def test_a_stale_decision_changes_nothing(world: World) -> None:
    rt = runtime(FlakyPlanner())
    await rt.advance(BUSINESS, world.job(KIND_GENERATE, True))
    approve = world.decide("approved")
    approval = world.jobs[approve].approval_id
    assert approval is not None
    world.approvals[approval] = Approval(**{**vars(world.approvals[approval]),
                                            "superseded_at": NOW})
    world.stage = "plan_review"
    await rt.advance(BUSINESS, approve)
    assert world.run_status == "waiting_for_decision"
    assert world.outcomes[-1] == ("succeeded", worker.UNCHANGED, None)


async def test_planning_off_fails_at_once_and_releases_the_hold(world: World) -> None:
    unavailable = PlannerError(FailureClass.INVALID_INPUT, "planner_unavailable", "Not yet.")
    job = world.job(KIND_GENERATE, True)
    assert await runtime(FlakyPlanner([unavailable])).advance(BUSINESS, job) == "failed"
    assert world.stage == "brief" and world.plans == []
    assert world.settled == [(world.holds[credit_key(job)], 0)]
    assert world.outcomes == [("failed", "Not yet.", "planner_unavailable")]


async def test_a_throttled_model_is_retried_while_attempts_remain(world: World) -> None:
    busy = PlannerError(FailureClass.RATE_LIMITED, "model_rate_limited", "Busy.")
    job = world.job(KIND_GENERATE, True)
    assert await runtime(FlakyPlanner([busy])).advance(BUSINESS, job) == "retrying"
    assert world.settled == [] and world.stage == "planning"


async def test_a_used_up_daily_quota_ends_at_once_and_releases_the_hold(world: World) -> None:
    used_up = PlannerError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "Tomorrow.")
    job = world.job(KIND_GENERATE, True)
    planner = FlakyPlanner([used_up])
    assert await runtime(planner).advance(BUSINESS, job) == "failed"
    assert world.settled == [(world.holds[credit_key(job)], 0)] and world.stage == "brief"
    assert world.outcomes == [("failed", "Tomorrow.", "model_quota_exhausted")]


async def test_a_failed_redraft_returns_to_review_and_the_old_plan_can_be_approved(
    world: World,
) -> None:
    planner = FlakyPlanner()
    rt = runtime(planner)
    await rt.advance(BUSINESS, world.job(KIND_GENERATE, True))
    reject = world.decide("rejected")
    world.attempt = 3
    planner.failures.append(RuntimeError("model crashed"))
    assert await rt.advance(BUSINESS, reject) == "failed"
    assert world.stage == "plan_review" and len(world.plans) == 1
    assert world.settled[-1] == (world.holds[credit_key(reject)], 0)
    assert world.outcomes[-1][2] == "unexpected_error"

    world.attempt = 1
    approve = world.decide("approved")
    await rt.advance(BUSINESS, approve)
    assert world.run_status == "completed"


async def test_a_removed_campaign_fails_the_job(world: World) -> None:
    world.campaign_exists = False
    job = world.job(KIND_GENERATE, True)
    assert await runtime(FlakyPlanner()).advance(BUSINESS, job) == "failed"
    assert world.outcomes == [("failed", worker.GONE, "campaign_missing")]


async def test_an_unknown_occasion_date_fails_without_retrying(world: World) -> None:
    job = world.job(KIND_GENERATE, True, request={"occasion_id": str(uuid4())})
    assert await runtime(FlakyPlanner()).advance(BUSINESS, job) == "failed"
    assert world.outcomes[-1][2] == "occasion_not_found"
    assert world.stage == "brief"
