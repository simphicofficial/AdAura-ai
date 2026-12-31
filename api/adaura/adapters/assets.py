"""Uploaded images and campaign creative inputs through RLS (FR-040, D32).

An upload has three steps, and the API never touches the bytes:

1. ``create_intent`` refuses a wrong type or size, asks storage for a signed upload link to a
   path built from the new asset's own ID, and stores a pending asset with a ten-minute intent.
2. The browser uploads to the link.
3. ``complete`` uses the intent once and queues the check in the same transaction. The worker
   decides the asset from the bytes; the API role cannot mark one ready.

View links are issued only for a ready asset of the caller's business, and only for the
re-encoded copies: the original may still carry EXIF or GPS data and is never served. An asset
whose files were deleted has no view link.

Generated images are written by a worker only (``record_generated``), one per job, already
checked and re-encoded. The API cannot create or change one.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID, uuid4

import psycopg
from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import invalidate_content
from adaura.adapters.fittings import supersede_stale
from adaura.adapters.jobs import enqueue_job
from adaura.adapters.postgres import fetch_all, fetch_one, together
from adaura.adapters.storage import ObjectStore
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.campaigns.jobs import QueuePool, RetryPolicy
from adaura.domain.creative.assets import (
    UPLOAD_KINDS,
    VALIDATOR_VERSION,
    VIEW_TTL_SECONDS,
    VIEWABLE,
    Asset,
    AssetKind,
    AssetRefused,
    AssetStatus,
    ContentType,
    CreativeInput,
    InputImage,
    Intent,
    RejectionReason,
    Rendition,
    check_declared,
    check_intent,
    object_key,
    plan_creative_input,
)
from adaura.domain.creative.generation import STAGE_GENERATING

VALIDATE_KIND = "assets.validate_upload"
VALIDATE_TASK = "adaura.assets.validate_upload"
VALIDATE_POLICY = RetryPolicy(max_attempts=3)
EDITABLE_STATUSES = ("draft", "review")

_COLUMNS = ("id, kind, status, rejection_reason, content_type, byte_size, width, height, sha256,"
            " job_id, created_at, checked_at, removed_at")
# Two fixed statements, so no SQL text is ever assembled per call.
_ASSET = (f"select {_COLUMNS} from adaura.assets"  # noqa: S608 -- constant column list
          " where business_id = %s and id = %s")
_ASSET_LOCKED = _ASSET + " for update"


def asset_of(row: tuple[Any, ...]) -> Asset:
    return Asset(
        id=row[0],
        kind=AssetKind(row[1]),
        status=AssetStatus(row[2]),
        rejection_reason=RejectionReason(row[3]) if row[3] else None,
        content_type=ContentType(row[4]) if row[4] else None,
        byte_size=row[5],
        width=row[6],
        height=row[7],
        sha256=row[8],
        job_id=row[9],
        created_at=row[10],
        checked_at=row[11],
        removed_at=row[12],
    )


@dataclass(frozen=True)
class UploadTicket:
    asset: Asset
    upload_url: str
    content_type: ContentType
    expires_at: datetime


@dataclass(frozen=True)
class ViewLink:
    url: str
    expires_in: int


class AssetStore(Protocol):
    async def create_intent(self, member: Member, content_type: str, byte_size: int,
                            kind: AssetKind = AssetKind.PRODUCT) -> UploadTicket: ...

    async def complete(self, member: Member, asset_id: UUID) -> Asset: ...

    async def recent(self, member: Member, status: AssetStatus | None, limit: int,
                     kind: AssetKind | None = None) -> list[Asset]: ...

    async def get(self, member: Member, asset_id: UUID) -> Asset | None: ...

    async def view(self, member: Member, asset_id: UUID, rendition: Rendition) -> ViewLink: ...

    async def creative_input(self, member: Member, campaign_id: UUID) -> CreativeInput: ...

    async def save_creative_input(self, member: Member, campaign_id: UUID,
                                  asset_ids: list[UUID], primary: UUID,
                                  expected_revision: int) -> CreativeInput: ...


async def _asset(conn: AsyncConnection, business_id: UUID, asset_id: UUID,
                 lock: bool = False) -> Asset | None:
    cursor = await conn.execute(_ASSET_LOCKED if lock else _ASSET, (business_id, asset_id))
    row = await cursor.fetchone()
    return asset_of(row) if row else None


async def _audit(conn: AsyncConnection, member: Member, action: str, target_type: str,
                 target_id: UUID, details: dict[str, Any]) -> None:
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, %s, %s, %s)",
        (member.business_id, member.user_id, member.role.value, action, target_type,
         str(target_id), Jsonb(details)),
    )


async def _creative_input(conn: AsyncConnection, business_id: UUID,
                          campaign_id: UUID) -> CreativeInput:
    head, chosen = await together(
        conn,
        fetch_one(conn, "select revision, updated_at from adaura.campaign_creative_inputs"
                  " where business_id = %s and campaign_id = %s", (business_id, campaign_id)),
        fetch_all(conn, "select asset_id, position, is_primary"
                  " from adaura.campaign_creative_input_images"
                  " where business_id = %s and campaign_id = %s order by position",
                  (business_id, campaign_id)),
    )
    if head is None:
        return CreativeInput(campaign_id, 0, (), None)
    images = tuple(InputImage(r[0], r[1], r[2]) for r in chosen)
    return CreativeInput(campaign_id, head[0], images, head[1])


class PostgresAssetStore:
    def __init__(self, pool: AsyncConnectionPool, storage: ObjectStore) -> None:
        self._pool = pool
        self._storage = storage

    async def create_intent(self, member: Member, content_type: str, byte_size: int,
                            kind: AssetKind = AssetKind.PRODUCT) -> UploadTicket:
        if kind not in UPLOAD_KINDS:  # generated images are written by a worker only
            raise AssetRefused("unsupported_type")
        declared = check_declared(content_type, byte_size)
        asset_id = uuid4()
        key = object_key(member.business_id, asset_id, Rendition.ORIGINAL, declared, kind)
        # Signed before any row exists and outside a transaction: a storage outage leaves
        # nothing behind, and no database connection waits on the network.
        upload_url = await self._storage.signed_upload(key)
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "insert into adaura.assets (id, business_id, kind, declared_content_type,"
                " declared_bytes, original_key) values (%s, %s, %s, %s, %s, %s)",
                (asset_id, member.business_id, kind.value, declared.value, byte_size, key),
            )
            cursor = await conn.execute(
                "insert into adaura.upload_intents (business_id, asset_id) values (%s, %s)"
                " returning expires_at",
                (member.business_id, asset_id),
            )
            row = await cursor.fetchone()
            assert row is not None
            asset = await _asset(conn, member.business_id, asset_id)
            assert asset is not None
        return UploadTicket(asset, upload_url, declared, row[0])

    async def complete(self, member: Member, asset_id: UUID) -> Asset:
        async with tenant_transaction(self._pool, member) as conn:
            asset = await _asset(conn, member.business_id, asset_id, lock=True)
            if asset is None:
                raise AssetRefused("not_found")
            cursor = await conn.execute(
                "select expires_at, used_at, now() from adaura.upload_intents"
                " where business_id = %s and asset_id = %s for update",
                (member.business_id, asset_id),
            )
            row = await cursor.fetchone()
            # Every asset is created with its intent; one without it cannot be completed.
            if row is None:
                raise AssetRefused("upload_used")
            check_intent(Intent(asset_id, row[0], row[1]), row[2])
            try:
                await conn.execute(
                    "update adaura.upload_intents set used_at = now()"
                    " where business_id = %s and asset_id = %s",
                    (member.business_id, asset_id),
                )
            except psycopg.errors.Error as error:
                if error.sqlstate == "AD006":  # expired between the check and the write
                    raise AssetRefused("upload_expired") from error
                raise
            job_id = await enqueue_job(
                conn,
                business_id=member.business_id,
                kind=VALIDATE_KIND,
                subject_id=asset_id,
                pool=QueuePool.INTERACTIVE,
                task_name=VALIDATE_TASK,
                description="Check an uploaded image",
                created_by=member.user_id,
                payload={"asset_id": str(asset_id)},
                policy=VALIDATE_POLICY,
            )
            await conn.execute(
                "update adaura.assets set job_id = %s where business_id = %s and id = %s",
                (job_id, member.business_id, asset_id),
            )
            done = await _asset(conn, member.business_id, asset_id)
            assert done is not None
            return done

    async def recent(self, member: Member, status: AssetStatus | None, limit: int,
                     kind: AssetKind | None = None) -> list[Asset]:
        # Without a kind the list is the member's own uploads; generated images are asked for
        # by name.
        kinds = [kind.value] if kind else sorted(k.value for k in UPLOAD_KINDS)
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                f"select {_COLUMNS} from adaura.assets where business_id = %s"  # noqa: S608 -- constant column list, values bound
                " and kind = any(%s) and (%s::text is null or status = %s)"
                " order by created_at desc, id desc limit %s",
                (member.business_id, kinds, status.value if status else None,
                 status.value if status else None, limit),
            )
            return [asset_of(row) for row in await cursor.fetchall()]

    async def get(self, member: Member, asset_id: UUID) -> Asset | None:
        async with tenant_read(self._pool, member) as conn:
            return await _asset(conn, member.business_id, asset_id)

    async def view(self, member: Member, asset_id: UUID, rendition: Rendition) -> ViewLink:
        if rendition not in VIEWABLE:
            raise AssetRefused("not_found")
        column = "clean_key" if rendition is Rendition.CLEAN else "preview_key"
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                f"select status, {column}, removed_at from adaura.assets"  # noqa: S608 -- one of two constant column names
                " where business_id = %s and id = %s",
                (member.business_id, asset_id),
            )
            row = await cursor.fetchone()
        if row is None:
            raise AssetRefused("not_found")
        if row[2] is not None:
            raise AssetRefused("asset_removed")
        if row[0] != AssetStatus.READY.value or row[1] is None:
            raise AssetRefused("asset_not_ready")
        # The path comes from the caller's own row, read under RLS; the link is made after the
        # transaction so the connection is free while storage answers.
        url = await self._storage.signed_view(row[1], VIEW_TTL_SECONDS)
        return ViewLink(url, VIEW_TTL_SECONDS)

    async def creative_input(self, member: Member, campaign_id: UUID) -> CreativeInput:
        async with tenant_read(self._pool, member) as conn:
            campaign, found = await together(
                conn,
                fetch_one(conn, "select 1 from adaura.campaigns where business_id = %s and id = %s",
                          (member.business_id, campaign_id)),
                _creative_input(conn, member.business_id, campaign_id),
            )
        if campaign is None:
            raise AssetRefused("not_found")
        return found

    async def save_creative_input(self, member: Member, campaign_id: UUID,
                                  asset_ids: list[UUID], primary: UUID,
                                  expected_revision: int) -> CreativeInput:
        async with tenant_transaction(self._pool, member) as conn:
            # The campaign row is the lock: two editors saving at once queue here.
            cursor = await conn.execute(
                "select status::text, stage from adaura.campaigns"
                " where business_id = %s and id = %s for update",
                (member.business_id, campaign_id),
            )
            row = await cursor.fetchone()
            if row is None:
                raise AssetRefused("not_found")
            if row[0] not in EDITABLE_STATUSES:
                raise AssetRefused("content_locked")
            if row[1] == STAGE_GENERATING:
                # The set being generated is made from these images.
                raise AssetRefused("generation_in_progress")
            current = await _creative_input(conn, member.business_id, campaign_id)
            if current.revision != expected_revision:
                raise AssetRefused("stale_revision")
            cursor = await conn.execute(
                "select id, kind, status from adaura.assets"
                " where business_id = %s and id = any(%s)",
                (member.business_id, asset_ids),
            )
            known = {r[0]: (AssetKind(r[1]), AssetStatus(r[2])) for r in await cursor.fetchall()}
            images = plan_creative_input(asset_ids, primary, known)
            if current.revision == 0:
                await conn.execute(
                    "insert into adaura.campaign_creative_inputs (business_id, campaign_id)"
                    " values (%s, %s)",
                    (member.business_id, campaign_id),
                )
            else:
                # The trigger raises the revision and records who changed it.
                await conn.execute(
                    "update adaura.campaign_creative_inputs set updated_at = now()"
                    " where business_id = %s and campaign_id = %s",
                    (member.business_id, campaign_id),
                )
                await conn.execute(
                    "delete from adaura.campaign_creative_input_images"
                    " where business_id = %s and campaign_id = %s",
                    (member.business_id, campaign_id),
                )
            for image in images:
                await conn.execute(
                    "insert into adaura.campaign_creative_input_images"
                    " (business_id, campaign_id, asset_id, position, is_primary)"
                    " values (%s, %s, %s, %s, %s)",
                    (member.business_id, campaign_id, image.asset_id, image.position,
                     image.is_primary),
                )
            # A fitting made from another main image no longer matches the campaign.
            superseded = await supersede_stale(conn, member.business_id, campaign_id)
            # So does a set generated from other images, or from a fitting that just ended.
            stale = await invalidate_content(conn, member.business_id, campaign_id)
            await _audit(conn, member, "campaign.creative_input_saved", "campaigns", campaign_id,
                         {"assets": [str(a) for a in asset_ids], "primary": str(primary),
                          "fittings_superseded": [str(f) for f in superseded],
                          "sets_stale": [str(s) for s in stale]})
            return await _creative_input(conn, member.business_id, campaign_id)


# Worker side: the check task records its decision through these, inside business_transaction.


@dataclass(frozen=True)
class PendingUpload:
    status: AssetStatus
    original_key: str
    declared: ContentType


async def load_upload(conn: AsyncConnection, asset_id: UUID) -> PendingUpload | None:
    cursor = await conn.execute(
        "select status, original_key, declared_content_type from adaura.assets"
        " where id = %s for update",
        (asset_id,),
    )
    row = await cursor.fetchone()
    return PendingUpload(AssetStatus(row[0]), row[1], ContentType(row[2])) if row else None


async def record_ready(conn: AsyncConnection, asset_id: UUID, *, content_type: ContentType,
                       clean_key: str, preview_key: str, byte_size: int, width: int,
                       height: int, sha256: str, original_sha256: str) -> bool:
    """False when the asset is gone or was decided by another attempt."""
    cursor = await conn.execute(
        "update adaura.assets set status = 'ready', content_type = %s, clean_key = %s,"
        " preview_key = %s, byte_size = %s, width = %s, height = %s, sha256 = %s,"
        " original_sha256 = %s, validator_version = %s"
        " where id = %s and status = 'pending' returning id",
        (content_type.value, clean_key, preview_key, byte_size, width, height, sha256,
         original_sha256, VALIDATOR_VERSION, asset_id),
    )
    return await cursor.fetchone() is not None


async def record_rejected(conn: AsyncConnection, asset_id: UUID,
                          reason: RejectionReason) -> bool:
    cursor = await conn.execute(
        "update adaura.assets set status = 'rejected', rejection_reason = %s"
        " where id = %s and status = 'pending' returning id",
        (reason.value, asset_id),
    )
    return await cursor.fetchone() is not None


@dataclass(frozen=True)
class StaleUpload:
    business_id: UUID
    asset_id: UUID
    original_key: str
    status: AssetStatus


async def stale_uploads(pool: AsyncConnectionPool, limit: int) -> list[StaleUpload]:
    """Uploads to clean up, across businesses (IDs and paths only, worker definer function)."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute(
            "select business_id, asset_id, original_key, status from adaura.stale_uploads(%s)",
            (limit,),
        )
        return [StaleUpload(r[0], r[1], r[2], AssetStatus(r[3])) for r in await cursor.fetchall()]


async def forget_upload(conn: AsyncConnection, asset_id: UUID) -> None:
    """Drop an upload that was never completed. Its intent goes with it."""
    await conn.execute("delete from adaura.assets where id = %s and status = 'pending'",
                       (asset_id,))


async def mark_swept(conn: AsyncConnection, asset_id: UUID) -> None:
    await conn.execute(
        "update adaura.assets set swept_at = now()"
        " where id = %s and status = 'rejected' and swept_at is null",
        (asset_id,),
    )


# Generated images: written by the worker that made them, never by the API.


@dataclass(frozen=True)
class StoredFiles:
    """Where an asset's files are. The original exists for uploads only."""

    asset_id: UUID
    content_type: ContentType | None
    clean_key: str | None
    preview_key: str | None
    original_key: str | None
    removed: bool
    # Of the clean file, as recorded when it was stored.
    sha256: str | None = None

    @property
    def keys(self) -> list[str]:
        return [key for key in (self.original_key, self.clean_key, self.preview_key) if key]


async def stored_files(conn: AsyncConnection, asset_id: UUID) -> StoredFiles | None:
    cursor = await conn.execute(
        "select content_type, clean_key, preview_key, original_key, removed_at is not null,"
        " sha256 from adaura.assets where id = %s and status = 'ready'",
        (asset_id,),
    )
    row = await cursor.fetchone()
    if row is None:
        return None
    return StoredFiles(asset_id, ContentType(row[0]) if row[0] else None, row[1], row[2], row[3],
                       bool(row[4]), row[5])


async def generated_asset(conn: AsyncConnection, business_id: UUID, job_id: UUID) -> UUID | None:
    """The image this job already stored, if an earlier attempt got that far."""
    cursor = await conn.execute(
        "select id from adaura.assets where business_id = %s and job_id = %s"
        " and kind = 'generated' and output_slot = 0",
        (business_id, job_id),
    )
    row = await cursor.fetchone()
    return row[0] if row else None


async def record_generated(conn: AsyncConnection, business_id: UUID, asset_id: UUID,
                           job_id: UUID, *, content_type: ContentType, clean_key: str,
                           preview_key: str, byte_size: int, width: int, height: int,
                           sha256: str, output_slot: int = 0) -> None:
    """Insert the checked, re-encoded image a job made. One per job and output slot: a second
    attempt that reaches this point finds the first one's row and inserts nothing. A model or
    a fitting uses slot 0; a generation set uses one slot per visual attempt."""
    await conn.execute(
        "insert into adaura.assets (id, business_id, kind, job_id, output_slot, clean_key,"
        " preview_key, content_type, byte_size, width, height, sha256, validator_version)"
        " values (%s, %s, 'generated', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
        " on conflict (business_id, job_id, output_slot) where kind = 'generated' do nothing",
        (asset_id, business_id, job_id, output_slot, clean_key, preview_key,
         content_type.value, byte_size, width, height, sha256, VALIDATOR_VERSION),
    )


async def mark_removed(conn: AsyncConnection, asset_id: UUID) -> None:
    await conn.execute(
        "update adaura.assets set removed_at = now() where id = %s and removed_at is null",
        (asset_id,),
    )
