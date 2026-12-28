import contextlib
import logging
from collections.abc import AsyncIterator
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from langgraph.checkpoint.memory import InMemorySaver

from adaura.adapters.ai.planner import (
    FixturePlanner,
    PlannerError,
    PlannerResult,
    UnavailablePlanner,
)
from adaura.adapters.ai_usage import (
    PostgresUsageMeter,
    Stopwatch,
    UsageRecord,
    outcome_of,
)
from adaura.adapters.planning import credit_key
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.campaigns.jobs import FailureClass, JobFailure
from adaura.domain.planning.drafting import draft
from adaura.domain.planning.plans import PlanningInput, to_document
from adaura.workers import backups
from adaura.workers.backups import Lineup
from adaura.workers.planning import PlanningRuntime
from tests.unit.creative_fakes import CAPS
from tests.unit.test_planner import INPUTS, TODAY

pytestmark = pytest.mark.anyio

BUSINESS, JOB = uuid4(), uuid4()


def record(**changes: Any) -> UsageRecord:
    base = UsageRecord(job_id=JOB, operation_key="fitting.generate:x", capability="image",
                       provider="gemini", model="gemini-3.1-flash-image", outcome="ok",
                       latency_ms=1200)
    return replace(base, **changes)


def test_a_failure_code_reads_as_an_outcome() -> None:
    assert outcome_of(None) == "ok"
    assert outcome_of("model_refused") == "refused"
    assert outcome_of("model_rate_limited") == "rate_limited"
    assert outcome_of("model_output_invalid") == "invalid_output"
    assert outcome_of("plan_invalid") == "invalid_output"
    for code in ("model_unavailable", "model_gone", "unexpected_error", "anything_else"):
        assert outcome_of(code) == "error"


def test_a_usage_row_is_priced_from_the_dated_list() -> None:
    assert record(image_count=1, input_tokens=1_000_000).estimated_usd_micros == 567_000
    assert record().estimated_usd_micros == 0
    assert record(model="fixture-image-v1", provider="fixture",
                  image_count=3).estimated_usd_micros == 0
    # A refused call that produced nothing still costs its prompt tokens.
    assert record(outcome="refused", input_tokens=2_000).estimated_usd_micros == 1_000


def test_the_stopwatch_reports_whole_milliseconds_within_the_column_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = [100.0]
    monkeypatch.setattr("adaura.adapters.ai_usage.time.monotonic", lambda: now[0])
    watch = Stopwatch()
    now[0] = 101.2345
    assert watch.elapsed_ms() == 1234
    now[0] = 100.0 + 5 * 3600
    assert watch.elapsed_ms() == 3_600_000


class BrokenPool:
    def connection(self) -> Any:
        raise ConnectionError("database is down")


async def test_a_metering_failure_is_logged_and_never_fails_the_job(
    caplog: pytest.LogCaptureFixture,
) -> None:
    meter = PostgresUsageMeter(BrokenPool())  # type: ignore[arg-type]
    with caplog.at_level(logging.ERROR, logger="adaura.adapters.ai_usage"):
        await meter.record(BUSINESS, record())
    assert "ai_usage_not_recorded" in caplog.text and "ConnectionError" in caplog.text
    assert "database is down" not in caplog.text


# The planning worker meters every planner call -------------------------------------------


class Meter:
    def __init__(self) -> None:
        self.rows: list[tuple[UUID, UsageRecord]] = []

    async def record(self, business_id: UUID, record: UsageRecord) -> None:
        self.rows.append((business_id, record))


class ScriptedPlanner:
    provider = "gemini"
    model = "gemini-3.5-flash-lite"

    def __init__(self, *steps: dict[str, Any] | Exception) -> None:
        self.steps = list(steps)

    async def plan(self, inputs: PlanningInput) -> PlannerResult:
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        return PlannerResult(step, self.model, "planner.v1", input_tokens=900,
                             output_tokens=400)


def runtime(planner: Any, meter: Meter | None) -> PlanningRuntime:
    return PlanningRuntime(None, Lineup(planner), None, InMemorySaver(),  # type: ignore[arg-type]
                           meter=meter)


async def test_one_planner_call_writes_one_usage_row() -> None:
    meter = Meter()
    good = to_document(draft(INPUTS))
    await runtime(ScriptedPlanner(good), meter)._draft(INPUTS, BUSINESS, JOB)
    [(business, row)] = meter.rows
    assert business == BUSINESS
    assert (row.job_id, row.operation_key, row.capability) == (JOB, credit_key(JOB), "plan")
    assert (row.provider, row.model, row.outcome) == ("gemini", "gemini-3.5-flash-lite", "ok")
    assert (row.input_tokens, row.output_tokens, row.image_count) == (900, 400, 0)
    assert row.attempt is None and row.latency_ms >= 0
    assert row.estimated_usd_micros == 270 + 1000


@pytest.mark.parametrize("room", [True, False])
async def test_a_backup_planner_is_metered_and_capped(monkeypatch: pytest.MonkeyPatch,
                                                      room: bool) -> None:
    @contextlib.asynccontextmanager
    async def transaction(pool: Any, business_id: UUID) -> AsyncIterator[None]:
        assert business_id == BUSINESS
        yield None

    async def spend_today(conn: Any) -> Spend:
        return Spend(0 if room else CAPS.calls_per_business, 0, 0)

    monkeypatch.setattr(backups, "business_transaction", transaction)
    monkeypatch.setattr(backups, "spend_today", spend_today)
    meter = Meter()
    busy = PlannerError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
    backup = ScriptedPlanner(to_document(draft(INPUTS)))
    backup.model = "gemini-3.1-flash-lite"
    planning = PlanningRuntime(None, Lineup(ScriptedPlanner(busy), backup), None,  # type: ignore[arg-type]
                               InMemorySaver(), meter=meter, caps=CAPS)
    if room:
        _, model, _ = await planning._draft(INPUTS, BUSINESS, JOB)
        assert model == "gemini-3.1-flash-lite"
    else:
        with pytest.raises(PlannerError):
            await planning._draft(INPUTS, BUSINESS, JOB)
    assert [(row.model, row.outcome) for _, row in meter.rows] == [
        ("gemini-3.5-flash-lite", "rate_limited"), ("gemini-3.1-flash-lite", "ok")][:1 + room]


async def test_a_corrected_draft_is_two_calls_and_two_rows() -> None:
    meter = Meter()
    good = to_document(draft(INPUTS))
    bad = {**good, "starts_on": TODAY.isoformat()}
    await runtime(ScriptedPlanner(bad, good), meter)._draft(INPUTS, BUSINESS, JOB)
    assert [row.outcome for _, row in meter.rows] == ["ok", "ok"]


@pytest.mark.parametrize(("error", "outcome"), [
    (PlannerError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy"), "rate_limited"),
    (PlannerError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "used"), "rate_limited"),
    (PlannerError(FailureClass.INVALID_INPUT, "model_refused", "no"), "refused"),
    (PlannerError(FailureClass.INVALID_INPUT, "model_output_invalid", "bad"), "invalid_output"),
    (PlannerError(FailureClass.TRANSIENT, "model_unavailable", "down"), "error"),
    (RuntimeError("bug"), "error"),
])
async def test_a_failed_planner_call_is_metered_too(error: Exception, outcome: str) -> None:
    meter = Meter()
    with pytest.raises(type(error)):
        await runtime(ScriptedPlanner(error), meter)._draft(INPUTS, BUSINESS, JOB)
    [(_, row)] = meter.rows
    assert (row.outcome, row.model, row.input_tokens) == (outcome, "gemini-3.5-flash-lite", 0)


async def test_an_unusable_answer_still_costs_its_tokens() -> None:
    meter = Meter()
    unreadable = PlannerError(FailureClass.INVALID_INPUT, "model_output_invalid", "bad",
                              input_tokens=900, output_tokens=40)
    with pytest.raises(PlannerError):
        await runtime(ScriptedPlanner(unreadable), meter)._draft(INPUTS, BUSINESS, JOB)
    [(_, row)] = meter.rows
    assert (row.input_tokens, row.output_tokens) == (900, 40)


async def test_a_planner_that_is_switched_off_made_no_call_and_writes_no_row() -> None:
    meter = Meter()
    with pytest.raises(PlannerError):
        await runtime(UnavailablePlanner(), meter)._draft(INPUTS, BUSINESS, JOB)
    assert meter.rows == []


async def test_the_fixture_planner_is_metered_at_zero_cost() -> None:
    meter = Meter()
    await runtime(FixturePlanner(), meter)._draft(INPUTS, BUSINESS, JOB)
    [(_, row)] = meter.rows
    assert (row.provider, row.model, row.estimated_usd_micros) == (
        "fixture", "fixture-planner-v1", 0)


async def test_without_a_meter_or_a_job_nothing_is_recorded() -> None:
    good = to_document(draft(INPUTS))
    await runtime(ScriptedPlanner(good), None)._draft(INPUTS, BUSINESS, JOB)
    meter = Meter()
    await runtime(ScriptedPlanner(good), meter)._draft(INPUTS)
    assert meter.rows == []
    bad = {**good, "phases": []}
    with pytest.raises(JobFailure):
        await runtime(ScriptedPlanner(bad, bad), meter)._draft(
            replace(INPUTS, feedback=None), BUSINESS, JOB)
    assert len(meter.rows) == 2
