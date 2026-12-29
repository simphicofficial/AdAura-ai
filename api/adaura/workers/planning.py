"""Planning jobs: draft a plan and move the G1 thread on (FR-025–031, D29–D31).

One task, ``adaura.planning.advance``, serves every planning job of a campaign:

- ``planning.generate`` (``POST …/plans``) starts the thread, or asks a thread waiting at G1
  for a new draft.
- ``planning.resume`` (``POST …/decisions``) resumes the thread at G1 with the decision's job.

The thread is the campaign's ``workflow_runs`` row and its checkpoints. After the graph pauses
or ends, the job closes in one transaction with its charge and the campaign's stage: one
credit when this job stored a plan, nothing otherwise. A job that fails for good releases its
hold and returns the campaign to the stage it came from.
"""

import logging
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from langchain_core.runnables import RunnableConfig
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Command
from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.planner import Planner, PlannerError, PlannerResult
from adaura.adapters.ai.provider_errors import QUOTA_EXHAUSTED
from adaura.adapters.ai_usage import Stopwatch, UsageMeter, UsageRecord, outcome_of
from adaura.adapters.brand_context import BrandContextReader
from adaura.adapters.credits import Reservation, reserve_credits, settle_credits
from adaura.adapters.events import Wakeups
from adaura.adapters.occasions import load_calendar, load_settings
from adaura.adapters.planning import (
    ADVANCE_TASK,
    KIND_GENERATE,
    PLAN_OPERATION,
    PLAN_POLICY,
    PlanningJob,
    credit_key,
    insert_generated,
    latest_plan,
    load_approval,
    load_campaign_facts,
    load_planning_job,
    plan_for_job,
    set_run_status,
    set_stage,
    workflow_run,
)
from adaura.adapters.tenancy import business_transaction
from adaura.domain.billing.spend_guard import Caps
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, should_retry
from adaura.domain.planning.drafting import unmet_wishes
from adaura.domain.planning.occasions import expand, local_today
from adaura.domain.planning.plans import (
    PLACEMENT,
    Brief,
    OccasionRef,
    PlanInvalid,
    PlanningInput,
    PlanRequest,
    from_document,
    validate,
)
from adaura.workers.backups import Lineup, ask, under_caps
from adaura.workers.runtime import TaskContext, run_durable
from adaura.workflows.planning import GateOutcome, compile_planning

log = logging.getLogger(__name__)
OCCASION_HORIZON = timedelta(days=400)
GATE = "gate_g1"

READY = "The plan is ready for review."
APPROVED = "The plan is approved."
UNCHANGED = "The plan did not change."
GONE = "The campaign was removed before its plan was drafted."
INVALID = "The drafted plan did not meet the plan rules. Try again."
UNEXPECTED = "Something went wrong while drafting the plan. We will try again."


def _failure(error: BaseException) -> JobFailure:
    if isinstance(error, JobFailure):
        return error
    if isinstance(error, PlannerError):
        if error.code == QUOTA_EXHAUSTED:
            # Nothing is answered until the provider's daily reset, hours away. Retrying would
            # only keep the member waiting for the same failure.
            return JobFailure(FailureClass.INVALID_INPUT, error.code, error.message)
        return JobFailure(error.failure, error.code, error.message)
    return JobFailure(FailureClass.TRANSIENT, "unexpected_error", UNEXPECTED)


def _plan_invalid(issues: dict[str, str]) -> str:
    return "Fix these problems in the plan: " + "; ".join(
        f"{name}: {reason}" for name, reason in sorted(issues.items()))


class PlanningRuntime:
    """Process-wide planning dependencies and the compiled graph."""

    def __init__(self, pool: AsyncConnectionPool, planners: Lineup[Planner],
                 brand: BrandContextReader,
                 checkpointer: Any,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC),
                 meter: UsageMeter | None = None, caps: Caps | None = None) -> None:
        self.pool = pool
        self.planners = planners
        self.caps = caps
        self.brand = brand
        self.clock = clock
        self.meter = meter
        self.graph: CompiledStateGraph = compile_planning(self.generate, self.decide,
                                                          checkpointer)

    # Graph callbacks ---------------------------------------------------------------------

    async def generate(self, business_id: UUID, campaign_id: UUID, job_id: UUID) -> UUID:
        """Draft, validate and store a plan for this job, once."""
        async with business_transaction(self.pool, business_id) as conn:
            existing = await plan_for_job(conn, job_id)
            if existing is not None:
                return existing
            inputs, refs = await self._inputs(conn, business_id, campaign_id, job_id)
        brief, model, prompt_version = await self._draft(inputs, business_id, job_id)
        async with business_transaction(self.pool, business_id) as conn:
            return await insert_generated(conn, business_id, campaign_id, job_id, brief, model,
                                          prompt_version, refs)

    async def decide(self, business_id: UUID, campaign_id: UUID,
                     job_id: UUID) -> GateOutcome:
        """What the job resuming G1 asks for, read from Postgres."""
        async with business_transaction(self.pool, business_id) as conn:
            job = await load_planning_job(conn, job_id)
            if job is None or job.campaign_id != campaign_id:
                return "invalid"
            if job.kind == KIND_GENERATE:
                return "regenerate"
            if job.approval_id is None:
                return "invalid"
            approval = await load_approval(conn, job.approval_id)
            latest = await latest_plan(conn, campaign_id)
        if approval is None or latest is None or approval.campaign_id != campaign_id \
                or approval.target_id != latest.id:
            return "invalid"
        if approval.decision == "rejected":
            return "regenerate"
        return "approved" if approval.standing else "invalid"

    # Drafting ----------------------------------------------------------------------------

    async def _inputs(self, conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                      job_id: UUID) -> tuple[PlanningInput, dict[str, Any]]:
        job = await load_planning_job(conn, job_id)
        facts = await load_campaign_facts(conn, campaign_id)
        if job is None or facts is None:
            raise JobFailure(FailureClass.INVALID_INPUT, "campaign_missing", GONE)
        previous = await latest_plan(conn, campaign_id)
        # What was asked with this draft comes first, then what the brief says now (D63). Asking
        # again without new wishes, as a rejection does, keeps those of the plan before it.
        earlier = previous.input_refs.get("request", {}) if previous and not job.request else {}
        request = (PlanRequest.from_payload(job.request).over(facts.wishes)
                   .over(PlanRequest.from_payload(earlier)))
        feedback = None
        if job.approval_id is not None:
            approval = await load_approval(conn, job.approval_id)
            feedback = approval.feedback if approval else None
        settings = await load_settings(conn)
        today = local_today(self.clock(), settings.timezone)
        calendar = await load_calendar(conn, today, today + OCCASION_HORIZON)
        brand = await self.brand.load(business_id, facts.brand_version)

        occasion: OccasionRef | None = None
        hashtags: tuple[str, ...] = ()
        lead: int | None = None
        tone: str | None = None
        if request.occasion_id is not None:
            found = [o for o in expand(calendar.catalog, calendar.customs, calendar.overrides,
                                       calendar.settings.region,
                                       (today, today + OCCASION_HORIZON), today,
                                       brand.fields.get("brand_name"))
                     if o.occasion_id == request.occasion_id and o.date > today
                     and (request.occurrence is None or o.occurrence == request.occurrence)]
            if not found:
                raise JobFailure(FailureClass.INVALID_INPUT, "occasion_not_found",
                                 "The chosen occasion has no upcoming date. Choose another.")
            first = found[0]
            occasion = OccasionRef(first.occasion_id, first.custom, first.occurrence,
                                   first.name, first.date)
            hashtags, lead, tone = first.hashtags, first.lead_days, first.tone

        inputs = PlanningInput(
            today=today,
            region=calendar.settings.region,
            campaign_name=facts.name,
            objective=Objective(facts.objective),
            product_name=facts.product_name,
            product_description=facts.product_description,
            presentation_mode=facts.presentation_mode,
            brand=brand.fields,
            references=tuple(r.text for r in brand.references),
            request=request,
            occasion=occasion,
            occasion_hashtags=tuple(hashtags),
            occasion_lead_days=lead,
            occasion_tone=tone,
            feedback=feedback,
            previous=previous.brief if previous else None,
        )
        refs = {
            "brand_version": facts.brand_version,
            "references": [r.url for r in brand.references],
            "request": request.to_payload(),
            "occasion": None if occasion is None else {
                "occasion_id": str(occasion.occasion_id), "occurrence": occasion.occurrence},
            "approval_id": str(job.approval_id) if job.approval_id else None,
            "previous_version": previous.version if previous else None,
        }
        return inputs, refs

    def _coerce(self, document: dict[str, Any], inputs: PlanningInput) -> Brief:
        """The objective, occasion and placement come from the campaign, never the model."""
        doc = {**document, "objective": inputs.objective.value, "placement": PLACEMENT,
               "occasion": None}
        if inputs.occasion is not None:
            ref = inputs.occasion
            doc["occasion"] = {"occasion_id": str(ref.occasion_id), "custom": ref.custom,
                               "occurrence": ref.occurrence, "name": ref.name,
                               "date": ref.date.isoformat()}
        return validate(from_document(doc), inputs.today)

    async def _ask(self, inputs: PlanningInput, business_id: UUID | None,
                   job_id: UUID | None) -> PlannerResult:
        """One answer of a planner, from a backup when the first cannot answer."""

        async def call(planner: Planner) -> PlannerResult:
            return await self._call(planner, inputs, business_id, job_id)

        async def allowed() -> bool:
            if self.caps is None or business_id is None:
                return False  # no way to know what was spent, so no further call
            return await under_caps(self.pool, business_id, self.caps, self.clock)()

        return await ask(self.planners, call, allowed)

    async def _call(self, planner: Planner, inputs: PlanningInput, business_id: UUID | None,
                    job_id: UUID | None) -> PlannerResult:
        """One planner call, metered whatever its outcome (D37). A planner that is switched
        off made no call, so it writes no row."""
        watch = Stopwatch()
        result: PlannerResult | None = None
        code: str | None = None
        tokens = (0, 0)
        try:
            result = await planner.plan(inputs)
            tokens = (result.input_tokens, result.output_tokens)
        except PlannerError as error:
            code, tokens = error.code, (error.input_tokens, error.output_tokens)
            raise
        except Exception:
            code = "unexpected_error"
            raise
        finally:
            if (self.meter is not None and business_id is not None and job_id is not None
                    and code != "planner_unavailable"):
                await self.meter.record(business_id, UsageRecord(
                    job_id=job_id, operation_key=credit_key(job_id), capability="plan",
                    provider=planner.provider,
                    model=result.model if result else planner.model,
                    outcome=outcome_of(code), latency_ms=watch.elapsed_ms(),
                    input_tokens=tokens[0], output_tokens=tokens[1]))
        return result

    async def _draft(self, inputs: PlanningInput, business_id: UUID | None = None,
                     job_id: UUID | None = None) -> tuple[Brief, str, str]:
        """One draft, and one corrected draft when the first breaks the plan rules or misses
        what the member asked for. A usable first draft is kept if the correction is not valid."""
        usable: tuple[Brief, str, str] | None = None
        result = await self._ask(inputs, business_id, job_id)
        try:
            brief = self._coerce(result.document, inputs)
            usable = brief, result.model, result.prompt_version
            unmet = unmet_wishes(brief, inputs)
            if not unmet:
                return usable
            note = _plan_invalid(unmet)
        except PlanInvalid as invalid:
            note = _plan_invalid(invalid.issues)
        retry = replace(inputs, feedback="\n".join(filter(None, [inputs.feedback, note])))
        try:
            result = await self._ask(retry, business_id, job_id)
            return self._coerce(result.document, inputs), result.model, result.prompt_version
        except (PlanInvalid, PlannerError) as invalid:
            if usable is not None:
                return usable
            if isinstance(invalid, PlannerError):
                raise
            log.info("plan draft invalid twice: %s", sorted(invalid.issues))
            raise JobFailure(FailureClass.INVALID_INPUT, "plan_invalid", INVALID) from invalid

    # Task body ---------------------------------------------------------------------------

    async def advance(self, business_id: UUID, job_id: UUID,
                      wakeups: Wakeups | None = None) -> str:
        """Returns the runtime outcome ('succeeded', 'failed', 'retrying', 'duplicate' …)."""

        async def body(ctx: TaskContext) -> None:
            async with ctx.transaction() as conn:
                job = await load_planning_job(conn, job_id)
                if job is None or await load_campaign_facts(conn, job.campaign_id) is None:
                    await ctx.fail(conn, GONE, "campaign_missing")
                    return
                run = await workflow_run(conn, business_id, job.campaign_id)
            config: RunnableConfig = {"configurable": {"thread_id": run.thread_id}}
            try:
                await self._step(config, business_id, job)
                snapshot = await self.graph.aget_state(config)
            except Exception as error:  # noqa: BLE001 -- classified, retried or recorded below
                failure = _failure(error)
                if failure.code == "unexpected_error":
                    log.error("planning job %s raised %s", job_id, type(error).__name__,
                              exc_info=error)
                if should_retry(PLAN_POLICY, failure.failure, ctx.claim.attempt):
                    raise failure from error
                await self._give_up(ctx, job, config, failure)
                return
            await self._close(ctx, job, run.id, snapshot.values, tuple(snapshot.next))

        return await run_durable(self.pool, business_id, job_id, ADVANCE_TASK, PLAN_POLICY,
                                 body, wakeups=wakeups)

    async def _step(self, config: RunnableConfig, business_id: UUID, job: PlanningJob) -> None:
        snapshot = await self.graph.aget_state(config)
        pending = tuple(snapshot.next)
        if GATE in pending:
            await self.graph.ainvoke(Command(resume={"job_id": str(job.id)}), config)
        elif pending:
            # A previous attempt stopped mid-step; continue it under this job.
            if snapshot.values.get("job_id") != str(job.id):
                await self.graph.aupdate_state(config, {"job_id": str(job.id)})
            await self.graph.ainvoke(None, config)
        else:
            await self.graph.ainvoke({"business_id": str(business_id),
                                      "campaign_id": str(job.campaign_id),
                                      "job_id": str(job.id)}, config)

    async def _hold(self, conn: AsyncConnection, job: PlanningJob) -> Reservation | None:
        # The API held the credit under this key; the call returns that hold unchanged.
        return await reserve_credits(conn, credit_key(job.id), PLAN_OPERATION) \
            if job.charged else None

    async def _close(self, ctx: TaskContext, job: PlanningJob, run_id: UUID,
                     values: dict[str, Any], pending: tuple[str, ...]) -> None:
        drafted = values.get("plan_job_id") == str(job.id)
        async with ctx.transaction() as conn:
            hold = await self._hold(conn, job)
            if hold is not None:
                await settle_credits(conn, hold.id, 1 if drafted else 0)
            if drafted:
                await set_stage(conn, job.campaign_id, "plan_review", only_from="planning")
            await set_run_status(conn, run_id, "waiting_for_decision" if pending else
                                 "completed")
            message = READY if drafted else APPROVED if not pending else UNCHANGED
            await ctx.succeed(conn, message)

    async def _give_up(self, ctx: TaskContext, job: PlanningJob, config: RunnableConfig,
                       failure: JobFailure) -> None:
        async with ctx.transaction() as conn:
            hold = await self._hold(conn, job)
            if hold is not None:
                await settle_credits(conn, hold.id, 0)
            latest = await latest_plan(conn, job.campaign_id)
            # Back to where the request came from: review keeps the last plan reviewable, a
            # brief (new, or reset by a material edit) waits for another request.
            review = job.from_stage == "plan_review" and latest is not None
            await set_stage(conn, job.campaign_id, "plan_review" if review else "brief",
                            only_from="planning")
            await ctx.fail(conn, failure.user_message, failure.code)
        if review and latest is not None:
            # Put the thread back at G1 on the latest plan, so the next decision resumes it.
            try:
                await self.graph.aupdate_state(
                    config, {"plan_version_id": str(latest.id), "outcome": ""},
                    as_node="plan_brief")
            except Exception as error:  # noqa: BLE001 -- the next job continues the thread
                log.warning("planning thread not reset after failure: %s",
                            type(error).__name__)
