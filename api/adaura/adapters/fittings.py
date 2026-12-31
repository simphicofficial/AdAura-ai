"""A campaign's selected model and its fittings through RLS (FR-042, D2, D35).

Every write locks the campaign row first, so the selected model, the main product image and
the fittings cannot move under each other inside one request. The database guards the same
rules a second time: a fitting can only be requested for the campaign's selected model and main
image, only the worker can deliver a result, and only an Owner or Editor can decide one.

A fitting names its exact inputs with a fingerprint. Whenever those inputs change (another
model, another main image, the presentation mode) the fittings that no longer match are marked
superseded in the transaction that made the change (``supersede_stale``).
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID, uuid4

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import invalidate_content, is_generating
from adaura.adapters.jobs import enqueue_job
from adaura.adapters.models import CREATIVE_POLICY, load_model
from adaura.adapters.postgres import fetch_one, together
from adaura.adapters.quotes import FITTING_OPERATION, PaidGate, admit, hold
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.campaigns.jobs import QueuePool
from adaura.domain.creative.fitting import (
    ON_MODEL,
    Decision,
    Fitting,
    FittingRefused,
    FittingStatus,
    Readiness,
    current_fingerprint,
    decide,
    readiness,
    request_fitting,
    stale_fittings,
    superseded_by_acceptance,
)
from adaura.domain.creative.models import FashionModel, check_selectable

FITTING_KIND = "creative.generate_fitting"
FITTING_TASK = "adaura.creative.generate_fitting"
EDITABLE_STATUSES = ("draft", "review")
MAX_FITTINGS = 50

_COLUMNS = ("id, campaign_id, model_id, product_asset_id, input_fingerprint, status,"
            " result_asset_id, failure_code, job_id, decided_by, decided_at, revision,"
            " created_at")
_FITTING = (f"select {_COLUMNS} from adaura.campaign_fittings"  # noqa: S608 -- constant column list
            " where business_id = %s and id = %s")
_FITTING_LOCKED = _FITTING + " for update"
_CAMPAIGN = ("select presentation_mode::text, status::text, revision, model_id"
             " from adaura.campaigns where business_id = %s and id = %s")
_CAMPAIGN_LOCKED = _CAMPAIGN + " for update"


def fitting_credit_key(job_id: UUID) -> str:
    return f"{FITTING_OPERATION}:{job_id}"


def fitting_of(row: tuple[Any, ...]) -> Fitting:
    return Fitting(
        id=row[0],
        campaign_id=row[1],
        model_id=row[2],
        product_asset_id=row[3],
        input_fingerprint=row[4],
        status=FittingStatus(row[5]),
        result_asset_id=row[6],
        failure_code=row[7],
        job_id=row[8],
        decided_by=row[9],
        decided_at=row[10],
        revision=int(row[11]),
        created_at=row[12],
    )


@dataclass(frozen=True)
class FittingInputs:
    """What a campaign's fittings are made from, as it stands now."""

    mode: str
    editable: bool
    revision: int
    model: FashionModel | None
    primary_image: UUID | None

    @property
    def fingerprint(self) -> str | None:
        """What a fitting must carry to match the campaign now. A product-only campaign and
        one without a usable model or a main image match nothing."""
        if self.mode != ON_MODEL:
            return None
        return current_fingerprint(self.model, self.primary_image)


@dataclass(frozen=True)
class Overview:
    campaign_id: UUID
    inputs: FittingInputs
    fittings: tuple[Fitting, ...]

    @property
    def readiness(self) -> Readiness:
        return readiness(self.inputs.mode, self.inputs.model, self.inputs.primary_image,
                         self.fittings)


async def load_inputs(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                      lock: bool = False) -> FittingInputs | None:
    row, primary = await together(
        conn,
        fetch_one(conn, _CAMPAIGN_LOCKED if lock else _CAMPAIGN, (business_id, campaign_id)),
        fetch_one(conn, "select asset_id from adaura.campaign_creative_input_images"
                  " where business_id = %s and campaign_id = %s and is_primary",
                  (business_id, campaign_id)),
    )
    if row is None:
        return None
    model = await load_model(conn, business_id, row[3]) if row[3] else None
    return FittingInputs(row[0], row[1] in EDITABLE_STATUSES, int(row[2]), model,
                         primary[0] if primary else None)


async def load_fittings(conn: AsyncConnection, business_id: UUID,
                        campaign_id: UUID) -> tuple[Fitting, ...]:
    """Newest first. Every fitting that still counts (generating, generated, accepted) is
    among the newest, because a new request supersedes or follows the earlier ones."""
    cursor = await conn.execute(
        f"select {_COLUMNS} from adaura.campaign_fittings"  # noqa: S608 -- constant column list, values bound
        " where business_id = %s and campaign_id = %s"
        " order by created_at desc, id desc limit %s",
        (business_id, campaign_id, MAX_FITTINGS),
    )
    return tuple(fitting_of(row) for row in await cursor.fetchall())


async def load_overview(conn: AsyncConnection, business_id: UUID,
                        campaign_id: UUID) -> Overview | None:
    inputs, fittings = await together(conn, load_inputs(conn, business_id, campaign_id),
                                      load_fittings(conn, business_id, campaign_id))
    return Overview(campaign_id, inputs, fittings) if inputs is not None else None


async def load_fitting(conn: AsyncConnection, business_id: UUID, fitting_id: UUID,
                       lock: bool = False) -> Fitting | None:
    cursor = await conn.execute(_FITTING_LOCKED if lock else _FITTING,
                                (business_id, fitting_id))
    row = await cursor.fetchone()
    return fitting_of(row) if row else None


async def _supersede(conn: AsyncConnection, business_id: UUID, ids: tuple[UUID, ...]) -> None:
    if ids:
        await conn.execute(
            "update adaura.campaign_fittings set status = 'superseded'"
            " where business_id = %s and id = any(%s) and status in ('generated', 'accepted')",
            (business_id, list(ids)),
        )


async def supersede_stale(conn: AsyncConnection, business_id: UUID,
                          campaign_id: UUID) -> tuple[UUID, ...]:
    """Mark the fittings that no longer match the campaign. Call it in the transaction that
    changed the model, the main image or the presentation mode, with the campaign row locked.
    A fitting still being generated is left to its worker, which rechecks the inputs."""
    inputs = await load_inputs(conn, business_id, campaign_id)
    if inputs is None:
        return ()
    stale = stale_fittings(await load_fittings(conn, business_id, campaign_id),
                           inputs.fingerprint)
    await _supersede(conn, business_id, stale)
    return stale


async def _audit(conn: AsyncConnection, member: Member, action: str, campaign_id: UUID,
                 details: dict[str, Any]) -> None:
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, 'campaign', %s, %s)",
        (member.business_id, member.user_id, member.role.value, action, str(campaign_id),
         Jsonb(details)),
    )


class FittingStore(Protocol):
    async def select_model(self, member: Member, campaign_id: UUID, model_id: UUID | None,
                           expected_revision: int) -> Overview: ...

    async def request(self, member: Member, campaign_id: UUID,
                      gate: PaidGate) -> tuple[Fitting, UUID]: ...

    async def overview(self, member: Member, campaign_id: UUID) -> Overview | None: ...

    async def decide(self, member: Member, campaign_id: UUID, fitting_id: UUID,
                     decision: Decision, expected_revision: int) -> Fitting: ...


class PostgresFittingStore:
    def __init__(self, pool: AsyncConnectionPool,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self._pool = pool
        self._clock = clock

    async def _overview(self, conn: AsyncConnection, member: Member,
                        campaign_id: UUID) -> Overview:
        found = await load_overview(conn, member.business_id, campaign_id)
        assert found is not None
        return found

    async def select_model(self, member: Member, campaign_id: UUID, model_id: UUID | None,
                           expected_revision: int) -> Overview:
        """Raises ``FittingRefused`` for the campaign and ``ModelRefused`` for the model."""
        async with tenant_transaction(self._pool, member) as conn:
            inputs = await load_inputs(conn, member.business_id, campaign_id, lock=True)
            if inputs is None:
                raise FittingRefused("not_found")
            if not inputs.editable:
                raise FittingRefused("content_locked")
            if inputs.revision != expected_revision:
                raise FittingRefused("stale_revision")
            if await is_generating(conn, member.business_id, campaign_id):
                raise FittingRefused("generation_in_progress")
            if inputs.mode != ON_MODEL:
                raise FittingRefused("not_on_model")
            if model_id is not None:
                check_selectable(await load_model(conn, member.business_id, model_id))
            await conn.execute(
                "update adaura.campaigns set model_id = %s where business_id = %s and id = %s",
                (model_id, member.business_id, campaign_id),
            )
            superseded = await supersede_stale(conn, member.business_id, campaign_id)
            stale = await invalidate_content(conn, member.business_id, campaign_id)
            await _audit(conn, member, "campaign.model_selected", campaign_id,
                         {"model_id": str(model_id) if model_id else None,
                          "fittings_superseded": [str(f) for f in superseded],
                          "sets_stale": [str(s) for s in stale]})
            return await self._overview(conn, member, campaign_id)

    async def request(self, member: Member, campaign_id: UUID,
                      gate: PaidGate) -> tuple[Fitting, UUID]:
        async with tenant_transaction(self._pool, member) as conn:
            inputs = await load_inputs(conn, member.business_id, campaign_id, lock=True)
            if inputs is None:
                raise FittingRefused("not_found")
            if inputs.editable and await is_generating(conn, member.business_id, campaign_id):
                raise FittingRefused("generation_in_progress")
            fittings = await load_fittings(conn, member.business_id, campaign_id)
            fingerprint = request_fitting(inputs.mode, inputs.editable, inputs.model,
                                          inputs.primary_image, fittings)
            assert inputs.model is not None and inputs.primary_image is not None
            quote = await admit(conn, member.business_id, FITTING_OPERATION, gate,
                                self._clock())
            fitting_id = uuid4()
            job_id = await enqueue_job(
                conn,
                business_id=member.business_id,
                kind=FITTING_KIND,
                subject_id=fitting_id,
                pool=QueuePool.INTERACTIVE,
                task_name=FITTING_TASK,
                description="Generate a fitting",
                created_by=member.user_id,
                payload={"fitting_id": str(fitting_id)},
                policy=CREATIVE_POLICY,
            )
            await hold(conn, fitting_credit_key(job_id), quote, job_id, member.user_id)
            await conn.execute(
                "insert into adaura.campaign_fittings (id, business_id, campaign_id, model_id,"
                " product_asset_id, input_fingerprint, job_id)"
                " values (%s, %s, %s, %s, %s, %s, %s)",
                (fitting_id, member.business_id, campaign_id, inputs.model.id,
                 inputs.primary_image, fingerprint, job_id),
            )
            await _audit(conn, member, "fitting.requested", campaign_id,
                         {"fitting_id": str(fitting_id), "job_id": str(job_id),
                          "model_id": str(inputs.model.id), "credits": quote.credits,
                          "rate_version": quote.rate_version})
            fitting = await load_fitting(conn, member.business_id, fitting_id)
            assert fitting is not None
        return fitting, job_id

    async def overview(self, member: Member, campaign_id: UUID) -> Overview | None:
        async with tenant_read(self._pool, member) as conn:
            return await load_overview(conn, member.business_id, campaign_id)

    async def decide(self, member: Member, campaign_id: UUID, fitting_id: UUID,
                     decision: Decision, expected_revision: int) -> Fitting:
        async with tenant_transaction(self._pool, member) as conn:
            # The campaign row first: two decisions on one campaign queue here, so exactly one
            # fitting can end up accepted.
            inputs = await load_inputs(conn, member.business_id, campaign_id, lock=True)
            if inputs is None:
                raise FittingRefused("not_found")
            fitting = await load_fitting(conn, member.business_id, fitting_id, lock=True)
            if fitting is None or fitting.campaign_id != campaign_id:
                raise FittingRefused("not_found")
            if not inputs.editable:
                raise FittingRefused("content_locked")
            if await is_generating(conn, member.business_id, campaign_id):
                # The set being generated is made from the fitting accepted now.
                raise FittingRefused("generation_in_progress")
            is_current = fitting.input_fingerprint == inputs.fingerprint
            # A fitting already decided answers "already_decided" whatever revision was sent.
            status = decide(fitting.status, decision, is_current=is_current)
            if fitting.revision != expected_revision:
                raise FittingRefused("stale_revision")
            replaced: tuple[UUID, ...] = ()
            if status is FittingStatus.ACCEPTED:
                # Before the new one is accepted: the index allows one accepted per campaign.
                replaced = superseded_by_acceptance(
                    await load_fittings(conn, member.business_id, campaign_id), fitting_id)
                await _supersede(conn, member.business_id, replaced)
            try:
                await conn.execute(
                    "update adaura.campaign_fittings set status = %s"
                    " where business_id = %s and id = %s",
                    (status.value, member.business_id, fitting_id),
                )
            except pg_errors.Error as error:
                # The database's own answer when the checks above were passed by a request
                # whose view was already out of date.
                if error.sqlstate == "AD006":
                    raise FittingRefused("fitting_stale") from error
                if error.sqlstate == "AD007":
                    raise FittingRefused("forbidden") from error
                raise
            # Content generated from another fitting no longer matches the campaign.
            stale = await invalidate_content(conn, member.business_id, campaign_id)
            await _audit(conn, member, f"fitting.{status.value}", campaign_id,
                         {"fitting_id": str(fitting_id),
                          "superseded": [str(f) for f in replaced],
                          "sets_stale": [str(s) for s in stale]})
            decided = await load_fitting(conn, member.business_id, fitting_id)
            assert decided is not None
        return decided


# Worker side: inside business_transaction, with no acting user.


async def finish_fitting(conn: AsyncConnection, fitting_id: UUID, *, status: FittingStatus,
                         asset_id: UUID, model: str, prompt_version: str) -> bool:
    """Deliver the result as ``generated``, or ``superseded`` when the inputs moved during
    the call. False when the fitting is gone or another attempt already finished it."""
    cursor = await conn.execute(
        "update adaura.campaign_fittings set status = %s, result_asset_id = %s, model = %s,"
        " prompt_version = %s where id = %s and status = 'generating' returning id",
        (status.value, asset_id, model, prompt_version, fitting_id),
    )
    return await cursor.fetchone() is not None


async def fail_fitting(conn: AsyncConnection, fitting_id: UUID, code: str) -> bool:
    cursor = await conn.execute(
        "update adaura.campaign_fittings set status = 'failed', failure_code = %s"
        " where id = %s and status = 'generating' returning id",
        (code, fitting_id),
    )
    return await cursor.fetchone() is not None
