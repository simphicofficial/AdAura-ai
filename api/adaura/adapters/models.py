"""A business's model library through RLS (FR-042, D2, D35).

A model is either an uploaded photo, usable only with a consent the database stamps with the
acting user, or an image a worker generates from a short description. The API can create a
model and archive it; only the worker can finish a generation, with the image its own job made.

A paid generation follows the "job first, then row" order so the row carries its job from the
start: the job and its outbox message, the credit hold, and the model row are written in one
transaction. A refusal at any point leaves nothing behind.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID, uuid4

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import invalidate_content
from adaura.adapters.jobs import enqueue_job
from adaura.adapters.quotes import MODEL_OPERATION, PaidGate, admit, hold
from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.campaigns.jobs import QueuePool, RetryPolicy
from adaura.domain.creative.assets import AssetKind, AssetStatus
from adaura.domain.creative.models import (
    FashionModel,
    ModelDescription,
    ModelSource,
    ModelStatus,
    Pose,
    check_archive,
    check_consent,
    check_model_photo,
    clean_name,
    describe,
)

MODEL_KIND = "creative.generate_model"
MODEL_TASK = "adaura.creative.generate_model"
CREATIVE_POLICY = RetryPolicy(max_attempts=3)
MAX_MODELS = 200

_COLUMNS = ("id, display_name, source, status, asset_id, description, failure_code, job_id,"
            " archived_at, revision, created_at")
_MODEL = (f"select {_COLUMNS} from adaura.fashion_models"  # noqa: S608 -- constant column list
          " where business_id = %s and id = %s")
_MODEL_LOCKED = _MODEL + " for update"


def model_credit_key(job_id: UUID) -> str:
    return f"{MODEL_OPERATION}:{job_id}"


def _description(value: Any) -> ModelDescription | None:
    if not value:
        return None
    return ModelDescription(value.get("appearance"), Pose(value["pose"]), value["direction"])


def model_of(row: tuple[Any, ...]) -> FashionModel:
    return FashionModel(
        id=row[0],
        display_name=row[1],
        source=ModelSource(row[2]),
        status=ModelStatus(row[3]),
        asset_id=row[4],
        description=_description(row[5]),
        failure_code=row[6],
        job_id=row[7],
        archived_at=row[8],
        revision=int(row[9]),
        created_at=row[10],
    )


async def load_model(conn: AsyncConnection, business_id: UUID, model_id: UUID,
                     lock: bool = False) -> FashionModel | None:
    cursor = await conn.execute(_MODEL_LOCKED if lock else _MODEL, (business_id, model_id))
    row = await cursor.fetchone()
    return model_of(row) if row else None


async def _audit(conn: AsyncConnection, member: Member, action: str, model_id: UUID,
                 details: dict[str, Any]) -> None:
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, 'fashion_models', %s, %s)",
        (member.business_id, member.user_id, member.role.value, action, str(model_id),
         Jsonb(details)),
    )


class ModelStore(Protocol):
    async def upload(self, member: Member, asset_id: UUID, display_name: str,
                     statement_version: str, confirmed: bool) -> FashionModel: ...

    async def generate(self, member: Member, display_name: str, appearance: str | None,
                       pose: str, direction: str,
                       gate: PaidGate) -> tuple[FashionModel, UUID]: ...

    async def list(self, member: Member, include_archived: bool) -> list[FashionModel]: ...

    async def get(self, member: Member, model_id: UUID) -> FashionModel | None: ...

    async def archive(self, member: Member, model_id: UUID,
                      expected_revision: int) -> FashionModel: ...


class PostgresModelStore:
    def __init__(self, pool: AsyncConnectionPool,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self._pool = pool
        self._clock = clock

    async def upload(self, member: Member, asset_id: UUID, display_name: str,
                     statement_version: str, confirmed: bool) -> FashionModel:
        version = check_consent(statement_version, confirmed)
        name = clean_name(display_name)
        async with tenant_transaction(self._pool, member) as conn:
            # The asset row is the lock: two models cannot claim one photo at once.
            cursor = await conn.execute(
                "select kind, status, removed_at is not null from adaura.assets"
                " where business_id = %s and id = %s for update",
                (member.business_id, asset_id),
            )
            asset = await cursor.fetchone()
            cursor = await conn.execute(
                "select 1 from adaura.fashion_models where business_id = %s and asset_id = %s",
                (member.business_id, asset_id),
            )
            in_use = await cursor.fetchone() is not None
            check_model_photo(
                AssetKind(asset[0]) if asset else None,
                AssetStatus(asset[1]) if asset else None,
                removed=bool(asset[2]) if asset else False,
                in_use=in_use,
            )
            model_id = uuid4()
            # The trigger records who confirmed the consent and when, from the transaction.
            await conn.execute(
                "insert into adaura.fashion_models (id, business_id, display_name, source,"
                " asset_id, consent_statement_version) values (%s, %s, %s, 'uploaded', %s, %s)",
                (model_id, member.business_id, name, asset_id, version),
            )
            await _audit(conn, member, "model.uploaded", model_id,
                         {"asset_id": str(asset_id), "consent_statement_version": version})
            model = await load_model(conn, member.business_id, model_id)
            assert model is not None
        return model

    async def generate(self, member: Member, display_name: str, appearance: str | None,
                       pose: str, direction: str,
                       gate: PaidGate) -> tuple[FashionModel, UUID]:
        name = clean_name(display_name)
        description = describe(appearance, pose, direction)
        async with tenant_transaction(self._pool, member) as conn:
            quote = await admit(conn, member.business_id, MODEL_OPERATION, gate, self._clock())
            model_id = uuid4()
            job_id = await enqueue_job(
                conn,
                business_id=member.business_id,
                kind=MODEL_KIND,
                subject_id=model_id,
                pool=QueuePool.INTERACTIVE,
                task_name=MODEL_TASK,
                description="Generate a model",
                created_by=member.user_id,
                payload={"model_id": str(model_id)},
                policy=CREATIVE_POLICY,
            )
            await hold(conn, model_credit_key(job_id), quote, job_id, member.user_id)
            await conn.execute(
                "insert into adaura.fashion_models (id, business_id, display_name, source,"
                " description, job_id) values (%s, %s, %s, 'generated', %s, %s)",
                (model_id, member.business_id, name, Jsonb(description.as_dict()), job_id),
            )
            await _audit(conn, member, "model.generation_requested", model_id,
                         {"job_id": str(job_id), "credits": quote.credits,
                          "rate_version": quote.rate_version})
            model = await load_model(conn, member.business_id, model_id)
            assert model is not None
        return model, job_id

    async def list(self, member: Member, include_archived: bool) -> list[FashionModel]:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                f"select {_COLUMNS} from adaura.fashion_models where business_id = %s"  # noqa: S608 -- constant column list, values bound
                " and (%s or archived_at is null)"
                " order by created_at desc, id desc limit %s",
                (member.business_id, include_archived, MAX_MODELS),
            )
            return [model_of(row) for row in await cursor.fetchall()]

    async def get(self, member: Member, model_id: UUID) -> FashionModel | None:
        async with tenant_transaction(self._pool, member) as conn:
            return await load_model(conn, member.business_id, model_id)

    async def archive(self, member: Member, model_id: UUID,
                      expected_revision: int) -> FashionModel:
        async with tenant_transaction(self._pool, member) as conn:
            check_archive(await load_model(conn, member.business_id, model_id, lock=True),
                          expected_revision)
            await conn.execute(
                "update adaura.fashion_models set archived_at = now()"
                " where business_id = %s and id = %s",
                (member.business_id, model_id),
            )
            # Campaigns still being edited lose the fittings made with this model. A campaign
            # past review keeps its record as it was approved.
            cursor = await conn.execute(
                "update adaura.campaign_fittings f set status = 'superseded'"
                " where f.business_id = %s and f.model_id = %s"
                " and f.status in ('generated', 'accepted')"
                " and exists (select 1 from adaura.campaigns c"
                "   where c.business_id = f.business_id and c.id = f.campaign_id"
                "   and c.status in ('draft', 'review'))"
                " returning f.id, f.campaign_id",
                (member.business_id, model_id),
            )
            rows = await cursor.fetchall()
            superseded = [str(row[0]) for row in rows]
            # Content generated with those fittings no longer matches its campaign. A set
            # still being generated is closed as stale by its worker.
            stale: list[str] = []
            for campaign_id in sorted({row[1] for row in rows}):
                stale += [str(s) for s in
                          await invalidate_content(conn, member.business_id, campaign_id)]
            await _audit(conn, member, "model.archived", model_id,
                         {"fittings_superseded": superseded, "sets_stale": stale})
            model = await load_model(conn, member.business_id, model_id)
            assert model is not None
        return model


# Worker side: inside business_transaction, with no acting user.


async def finish_model(conn: AsyncConnection, model_id: UUID, *, asset_id: UUID, model: str,
                       prompt_version: str) -> bool:
    """False when the model is gone or another attempt already finished it."""
    cursor = await conn.execute(
        "update adaura.fashion_models set status = 'ready', asset_id = %s, model = %s,"
        " prompt_version = %s where id = %s and status = 'generating' returning id",
        (asset_id, model, prompt_version, model_id),
    )
    return await cursor.fetchone() is not None


async def fail_model(conn: AsyncConnection, model_id: UUID, code: str) -> bool:
    cursor = await conn.execute(
        "update adaura.fashion_models set status = 'failed', failure_code = %s"
        " where id = %s and status = 'generating' returning id",
        (code, model_id),
    )
    return await cursor.fetchone() is not None


@dataclass(frozen=True)
class OrphanedGeneration:
    business_id: UUID
    subject: str  # 'model', 'fitting', 'set' or 'operation'
    subject_id: UUID


async def orphaned_generations(pool: AsyncConnectionPool, limit: int) -> list[OrphanedGeneration]:
    """Models, fittings and generation sets still in progress although their job failed (IDs
    only)."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute(
            "select business_id, subject, subject_id from adaura.orphaned_generations(%s)",
            (limit,),
        )
        return [OrphanedGeneration(r[0], r[1], r[2]) for r in await cursor.fetchall()]


@dataclass(frozen=True)
class PurgeTarget:
    business_id: UUID
    model_id: UUID
    asset_id: UUID


async def models_to_purge(pool: AsyncConnectionPool, limit: int) -> list[PurgeTarget]:
    """Models archived long enough ago that their files must go (IDs only)."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute(
            "select business_id, model_id, asset_id from adaura.models_to_purge(%s)", (limit,))
        return [PurgeTarget(r[0], r[1], r[2]) for r in await cursor.fetchall()]


async def mark_files_removed(conn: AsyncConnection, model_id: UUID) -> None:
    await conn.execute(
        "update adaura.fashion_models set files_removed_at = now()"
        " where id = %s and archived_at is not null and files_removed_at is null",
        (model_id,),
    )
