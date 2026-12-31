"""Campaign plans, G1 decisions and their planning jobs (FR-025–031, D29–D31).

API commands run in the member's tenant context:

- ``start`` asks for a plan draft. It locks the campaign, enqueues an interactive job, holds
  one ``plan.generate`` credit under the key ``plan.generate:{job}`` and moves the campaign to
  ``planning``, all in one transaction.
- ``edit`` stores a reviewer's change as a new, validated version of the latest plan.
- ``decide`` stores a G1 decision. The ``approvals_guard`` trigger rechecks the role, the
  stage, the latest version and its fingerprint. An approval moves the campaign on; a rejection
  holds a credit and enqueues a redraft. Either way a job resumes the planning workflow.

Worker helpers take a connection opened with ``business_transaction``, so every read and
write stays inside the business's row-level security.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any, Literal, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.credits import reserve_credits
from adaura.adapters.jobs import enqueue_job
from adaura.adapters.occasions import load_settings
from adaura.adapters.postgres import fetch_all, fetch_one, together
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.campaigns.jobs import QueuePool, RetryPolicy
from adaura.domain.planning.occasions import local_today
from adaura.domain.planning.plans import (
    Brief,
    PlanInvalid,
    PlanRequest,
    apply_edit,
    fingerprint,
    from_document,
    to_document,
    validate,
)

ADVANCE_TASK = "adaura.planning.advance"
KIND_GENERATE = "planning.generate"
KIND_RESUME = "planning.resume"
PLAN_OPERATION = "plan.generate"
GRAPH_NAME = "campaign_planning"
GRAPH_VERSION = "1"
# Model calls can be throttled or time out; three attempts with backoff, then the job fails
# and the held credit is released.
PLAN_POLICY = RetryPolicy(max_attempts=3)

PLANNABLE_STAGES = frozenset({"brief", "plan_review"})
ACTIVE_JOB = ("queued", "running", "retrying")

Decision = Literal["approved", "rejected"]
RefusalCode = Literal["not_found", "plan_in_progress", "not_plannable", "unknown_occasion",
                      "not_reviewable", "stale_version", "forbidden", "invalid_plan",
                      "gate_unavailable"]


def credit_key(job_id: UUID) -> str:
    """The credit hold of one drafting job. The worker settles it under the same key."""
    return f"{PLAN_OPERATION}:{job_id}"


class PlanRefused(Exception):
    def __init__(self, code: RefusalCode, details: dict[str, Any] | None = None) -> None:
        super().__init__(code)
        self.code: RefusalCode = code
        self.details = details or {}


@dataclass(frozen=True)
class PlanVersion:
    id: UUID
    campaign_id: UUID
    version: int
    source: str
    brief: Brief
    fingerprint: str
    model: str | None
    prompt_version: str | None
    input_refs: dict[str, Any]
    job_id: UUID | None
    created_by: UUID | None
    created_at: datetime


@dataclass(frozen=True)
class Approval:
    id: UUID
    campaign_id: UUID
    gate: str
    target_id: UUID
    target_version: int
    fingerprint: str
    decision: Decision
    feedback: str | None
    decided_by: UUID
    role_at_decision: str
    decided_at: datetime
    superseded_at: datetime | None

    @property
    def standing(self) -> bool:
        return self.decision == "approved" and self.superseded_at is None


@dataclass(frozen=True)
class DecisionResult:
    approval: Approval
    job_id: UUID
    stage: str


_VERSION = ("select id, campaign_id, version, source::text, brief, fingerprint, model,"
            " prompt_version, input_refs, job_id, created_by, created_at"
            " from adaura.plan_versions")
# Every gate stores the same approval row. G2 reads it through ``load_approval`` and
# ``gate_decisions`` too (``selections.py``), so the query text stays in this module.
_APPROVAL = ("select id, campaign_id, gate::text, target_id, target_version, fingerprint,"
             " decision::text, feedback, decided_by, role_at_decision::text, decided_at,"
             " superseded_at from adaura.approvals")


def _version(row: tuple[Any, ...]) -> PlanVersion:
    return PlanVersion(row[0], row[1], int(row[2]), row[3], from_document(row[4]), row[5],
                       row[6], row[7], dict(row[8]), row[9], row[10], row[11])


def approval_of(row: tuple[Any, ...]) -> Approval:
    return Approval(id=row[0], campaign_id=row[1], gate=row[2], target_id=row[3],
                    target_version=int(row[4]), fingerprint=row[5], decision=row[6],
                    feedback=row[7], decided_by=row[8], role_at_decision=row[9],
                    decided_at=row[10], superseded_at=row[11])


# Shared reads ---------------------------------------------------------------------------------

async def latest_plan(conn: AsyncConnection, campaign_id: UUID) -> PlanVersion | None:
    cursor = await conn.execute(
        f"{_VERSION} where campaign_id = %s order by version desc limit 1",  # noqa: S608 -- constant query, values bound
        (campaign_id,),
    )
    row = await cursor.fetchone()
    return _version(row) if row else None


async def load_approval(conn: AsyncConnection, approval_id: UUID) -> Approval | None:
    cursor = await conn.execute(f"{_APPROVAL} where id = %s", (approval_id,))  # noqa: S608 -- constant query, values bound
    row = await cursor.fetchone()
    return approval_of(row) if row else None


async def gate_decisions(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                         gate: str, limit: int = 50) -> list[Approval]:
    """Every decision of one gate of a campaign, newest first: standing, withdrawn and
    rejected ones alike."""
    cursor = await conn.execute(
        f"{_APPROVAL} where business_id = %s and campaign_id = %s and gate::text = %s"  # noqa: S608 -- constant query, values bound
        " order by decided_at desc, id desc limit %s",
        (business_id, campaign_id, gate, limit),
    )
    return [approval_of(row) for row in await cursor.fetchall()]


async def _lock_stage(conn: AsyncConnection, campaign_id: UUID) -> str:
    cursor = await conn.execute(
        "select stage from adaura.campaigns where id = %s for update", (campaign_id,))
    row = await cursor.fetchone()
    if row is None:
        raise PlanRefused("not_found")
    return str(row[0])


async def set_stage(conn: AsyncConnection, campaign_id: UUID, stage: str,
                    only_from: str | None = None) -> bool:
    cursor = await conn.execute(
        "update adaura.campaigns set stage = %s"
        " where id = %s and (%s::text is null or stage = %s) returning id",
        (stage, campaign_id, only_from, only_from),
    )
    return await cursor.fetchone() is not None


async def _planning_active(conn: AsyncConnection, campaign_id: UUID) -> bool:
    cursor = await conn.execute(
        "select 1 from adaura.jobs where kind in (%s, %s) and payload ->> 'campaign_id' = %s"
        " and status::text = any(%s) limit 1",
        (KIND_GENERATE, KIND_RESUME, str(campaign_id), list(ACTIVE_JOB)),
    )
    return await cursor.fetchone() is not None


async def _audit(conn: AsyncConnection, member: Member, action: str, campaign_id: UUID,
                 details: dict[str, Any]) -> None:
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, 'campaign', %s, %s)",
        (member.business_id, member.user_id, member.role.value, action, str(campaign_id),
         Jsonb(details)),
    )


async def _enqueue_planning(conn: AsyncConnection, member: Member, campaign_id: UUID,
                            kind: str, description: str, payload: dict[str, Any],
                            charged: bool) -> UUID:
    job_id = await enqueue_job(
        conn, business_id=member.business_id, kind=kind, subject_id=campaign_id,
        pool=QueuePool.INTERACTIVE, task_name=ADVANCE_TASK, description=description,
        created_by=member.user_id,
        payload={"campaign_id": str(campaign_id), "charged": charged, **payload},
        policy=PLAN_POLICY,
    )
    if charged:
        # Raises a BillingError (no credit, read-only) and the whole request rolls back.
        await reserve_credits(conn, credit_key(job_id), PLAN_OPERATION, job_id, member.user_id)
    return job_id


# API store ------------------------------------------------------------------------------------

class PlanStore(Protocol):
    async def start(self, member: Member, campaign_id: UUID, request: PlanRequest) -> UUID: ...

    async def versions(self, member: Member, campaign_id: UUID) -> list[PlanVersion] | None: ...

    async def version(self, member: Member, campaign_id: UUID,
                      version: int) -> PlanVersion | None: ...

    async def approvals(self, member: Member, campaign_id: UUID) -> list[Approval]: ...

    async def edit(self, member: Member, campaign_id: UUID, version: int,
                   changes: dict[str, Any]) -> PlanVersion: ...

    async def decide(self, member: Member, campaign_id: UUID, gate: str, target_version: int,
                     target_fingerprint: str, decision: Decision,
                     feedback: str | None) -> DecisionResult: ...


class PostgresPlanStore:
    def __init__(self, pool: AsyncConnectionPool,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self._pool = pool
        self._clock = clock

    async def _today(self, conn: AsyncConnection) -> date:
        settings = await load_settings(conn)
        return local_today(self._clock(), settings.timezone)

    async def start(self, member: Member, campaign_id: UUID, request: PlanRequest) -> UUID:
        async with tenant_transaction(self._pool, member) as conn:
            stage = await _lock_stage(conn, campaign_id)
            if stage == "planning":
                # A planning stage with no live job means the last draft failed for good;
                # asking again recovers it.
                if await _planning_active(conn, campaign_id):
                    raise PlanRefused("plan_in_progress")
            elif stage not in PLANNABLE_STAGES:
                raise PlanRefused("not_plannable", {"stage": stage})
            if request.occasion_id is not None:
                cursor = await conn.execute(
                    "select exists (select 1 from adaura.occasions where id = %s)"
                    " or exists (select 1 from adaura.business_occasions where id = %s)",
                    (request.occasion_id, request.occasion_id),
                )
                row = await cursor.fetchone()
                if not (row and row[0]):
                    raise PlanRefused("unknown_occasion")
            job_id = await _enqueue_planning(
                conn, member, campaign_id, KIND_GENERATE, "Draft the campaign plan",
                {"request": request.to_payload(), "from_stage": stage}, charged=True)
            await set_stage(conn, campaign_id, "planning")
            await _audit(conn, member, "plan.requested", campaign_id,
                         {"job_id": str(job_id), "from_stage": stage})
        return job_id

    async def versions(self, member: Member, campaign_id: UUID) -> list[PlanVersion] | None:
        async with tenant_read(self._pool, member) as conn:
            campaign, versions = await together(
                conn,
                fetch_one(conn, "select 1 from adaura.campaigns where id = %s", (campaign_id,)),
                fetch_all(conn, f"{_VERSION} where campaign_id = %s order by version desc limit 50",  # noqa: S608 -- constant query, values bound
                          (campaign_id,)),
            )
        return [_version(r) for r in versions] if campaign is not None else None

    async def version(self, member: Member, campaign_id: UUID,
                      version: int) -> PlanVersion | None:
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                f"{_VERSION} where campaign_id = %s and version = %s",  # noqa: S608 -- constant query, values bound
                (campaign_id, version),
            )
            row = await cursor.fetchone()
        return _version(row) if row else None

    async def approvals(self, member: Member, campaign_id: UUID) -> list[Approval]:
        async with tenant_read(self._pool, member) as conn:
            return await gate_decisions(conn, member.business_id, campaign_id, "g1")

    async def edit(self, member: Member, campaign_id: UUID, version: int,
                   changes: dict[str, Any]) -> PlanVersion:
        async with tenant_transaction(self._pool, member) as conn:
            stage = await _lock_stage(conn, campaign_id)
            if stage != "plan_review":
                raise PlanRefused("not_reviewable", {"stage": stage})
            latest = await latest_plan(conn, campaign_id)
            if latest is None:
                raise PlanRefused("not_reviewable", {"stage": stage})
            if latest.version != version:
                raise PlanRefused("stale_version", {"current_version": latest.version})
            try:
                brief = validate(apply_edit(latest.brief, changes), await self._today(conn))
            except PlanInvalid as invalid:
                raise PlanRefused("invalid_plan", {"field_errors": invalid.issues}) from invalid
            digest = fingerprint(brief)
            if digest == latest.fingerprint:
                return latest
            cursor = await conn.execute(
                "insert into adaura.plan_versions (business_id, campaign_id, source, brief,"
                " starts_on, ends_on, budget_minor, budget_kind, currency, fingerprint,"
                " input_refs) values (%s, %s, 'edited', %s, %s, %s, %s, %s, %s, %s, %s)"
                " returning id",
                (member.business_id, campaign_id, Jsonb(to_document(brief)), brief.starts_on,
                 brief.ends_on, brief.budget.amount_minor, brief.budget.kind,
                 brief.budget.currency, digest,
                 Jsonb({**latest.input_refs, "edited_from": latest.version})),
            )
            row = await cursor.fetchone()
            assert row is not None
            created = await latest_plan(conn, campaign_id)
            assert created is not None and created.id == row[0]
            await _audit(conn, member, "plan.edited", campaign_id,
                         {"version": created.version, "edited_from": latest.version,
                          "fields": sorted(changes)})
        return created

    async def decide(self, member: Member, campaign_id: UUID, gate: str, target_version: int,
                     target_fingerprint: str, decision: Decision,
                     feedback: str | None) -> DecisionResult:
        if gate != "g1":
            raise PlanRefused("gate_unavailable")
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "select id from adaura.plan_versions where campaign_id = %s and version = %s",
                (campaign_id, target_version),
            )
            target = await cursor.fetchone()
            if target is None:
                if await self._campaign_missing(conn, campaign_id):
                    raise PlanRefused("not_found")
                raise PlanRefused("stale_version")
            try:
                cursor = await conn.execute(
                    "insert into adaura.approvals (business_id, campaign_id, gate, target_id,"
                    " target_version, fingerprint, decision, feedback)"
                    " values (%s, %s, %s::adaura.approval_gate, %s, %s, %s,"
                    " %s::adaura.approval_decision, %s) returning id",
                    (member.business_id, campaign_id, gate, target[0], target_version,
                     target_fingerprint, decision, feedback),
                )
            except pg_errors.Error as error:
                if error.sqlstate == "AD006":
                    raise PlanRefused("stale_version") from error
                if error.sqlstate == "AD007":
                    raise PlanRefused("forbidden") from error
                raise
            row = await cursor.fetchone()
            assert row is not None
            approval = await load_approval(conn, row[0])
            assert approval is not None
            approved = decision == "approved"
            stage = "creative_input" if approved else "planning"
            job_id = await _enqueue_planning(
                conn, member, campaign_id, KIND_RESUME,
                "Record the plan approval" if approved else "Redraft the campaign plan",
                {"approval_id": str(approval.id), "from_stage": "plan_review"},
                charged=not approved)
            await set_stage(conn, campaign_id, stage)
            await _audit(conn, member, f"plan.{decision}", campaign_id,
                         {"gate": gate, "version": target_version, "job_id": str(job_id)})
        return DecisionResult(approval, job_id, stage)

    @staticmethod
    async def _campaign_missing(conn: AsyncConnection, campaign_id: UUID) -> bool:
        cursor = await conn.execute("select 1 from adaura.campaigns where id = %s",
                                    (campaign_id,))
        return await cursor.fetchone() is None


# Worker helpers -------------------------------------------------------------------------------

@dataclass(frozen=True)
class PlanningJob:
    id: UUID
    kind: str
    campaign_id: UUID
    charged: bool
    request: dict[str, Any]
    approval_id: UUID | None
    from_stage: str = "brief"


async def load_planning_job(conn: AsyncConnection, job_id: UUID) -> PlanningJob | None:
    cursor = await conn.execute(
        "select kind, payload from adaura.jobs where id = %s and kind in (%s, %s)",
        (job_id, KIND_GENERATE, KIND_RESUME),
    )
    row = await cursor.fetchone()
    if row is None:
        return None
    payload: dict[str, Any] = dict(row[1] or {})
    try:
        campaign_id = UUID(str(payload["campaign_id"]))
        approval = payload.get("approval_id")
        return PlanningJob(job_id, row[0], campaign_id, bool(payload.get("charged")),
                           dict(payload.get("request") or {}),
                           UUID(str(approval)) if approval else None,
                           str(payload.get("from_stage") or "brief"))
    except (KeyError, ValueError, TypeError):
        return None


@dataclass(frozen=True)
class CampaignFacts:
    name: str
    objective: str
    product_name: str
    product_description: str | None
    presentation_mode: str
    brand_version: int
    stage: str
    # What the campaign's brief asks of a plan now (D63).
    wishes: PlanRequest = field(default_factory=PlanRequest)


async def load_campaign_facts(conn: AsyncConnection, campaign_id: UUID) -> CampaignFacts | None:
    cursor = await conn.execute(
        "select c.name, c.objective::text, c.product_name, c.product_description,"
        " c.presentation_mode::text, v.version, c.stage, c.starts_on, c.budget_minor,"
        " c.budget_kind, c.currency, c.audience, c.days from adaura.campaigns c"
        " join adaura.brand_versions v"
        "   on v.business_id = c.business_id and v.id = c.brand_version_id"
        " where c.id = %s",
        (campaign_id,),
    )
    row = await cursor.fetchone()
    if row is None:
        return None
    return CampaignFacts(name=row[0], objective=row[1], product_name=row[2],
                         product_description=row[3], presentation_mode=row[4],
                         brand_version=int(row[5]), stage=row[6],
                         wishes=PlanRequest(starts_on=row[7], budget_minor=row[8],
                                            budget_kind=row[9], currency=row[10],
                                            audience=row[11], days=row[12]))


async def plan_for_job(conn: AsyncConnection, job_id: UUID) -> UUID | None:
    cursor = await conn.execute("select id from adaura.plan_versions where job_id = %s",
                                (job_id,))
    row = await cursor.fetchone()
    return row[0] if row else None


async def insert_generated(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                           job_id: UUID, brief: Brief, model: str, prompt_version: str,
                           input_refs: dict[str, Any]) -> UUID:
    """Store a drafted plan once per job; a redelivered job gets the same version back."""
    cursor = await conn.execute(
        "insert into adaura.plan_versions (business_id, campaign_id, source, brief, starts_on,"
        " ends_on, budget_minor, budget_kind, currency, fingerprint, model, prompt_version,"
        " input_refs, job_id) values (%s, %s, 'generated', %s, %s, %s, %s, %s, %s, %s, %s,"
        " %s, %s, %s) on conflict (business_id, job_id) where job_id is not null do nothing"
        " returning id",
        (business_id, campaign_id, Jsonb(to_document(brief)), brief.starts_on, brief.ends_on,
         brief.budget.amount_minor, brief.budget.kind, brief.budget.currency,
         fingerprint(brief), model[:100], prompt_version[:50], Jsonb(input_refs), job_id),
    )
    row = await cursor.fetchone()
    if row is not None:
        return UUID(str(row[0]))
    existing = await plan_for_job(conn, job_id)
    assert existing is not None
    return existing


@dataclass(frozen=True)
class WorkflowRun:
    id: UUID
    thread_id: str


async def workflow_run(conn: AsyncConnection, business_id: UUID,
                       campaign_id: UUID) -> WorkflowRun:
    """The campaign's planning thread, created on first use. Locks the campaign so two jobs
    cannot create two threads."""
    await conn.execute("select 1 from adaura.campaigns where id = %s for update",
                       (campaign_id,))
    cursor = await conn.execute(
        "select id, thread_id from adaura.workflow_runs where subject_type = 'campaign'"
        " and subject_id = %s and graph_name = %s order by created_at desc limit 1",
        (campaign_id, GRAPH_NAME),
    )
    row = await cursor.fetchone()
    if row is None:
        cursor = await conn.execute(
            "insert into adaura.workflow_runs (business_id, graph_name, graph_version,"
            " subject_type, subject_id) values (%s, %s, %s, 'campaign', %s)"
            " returning id, thread_id",
            (business_id, GRAPH_NAME, GRAPH_VERSION, campaign_id),
        )
        row = await cursor.fetchone()
        assert row is not None
    return WorkflowRun(row[0], row[1])


async def set_run_status(conn: AsyncConnection, run_id: UUID, status: str) -> None:
    await conn.execute(
        "update adaura.workflow_runs set status = %s::adaura.run_status where id = %s",
        (status, run_id),
    )
