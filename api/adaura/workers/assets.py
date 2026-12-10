"""Check an uploaded image and decide its asset (FR-040, D32), and sweep abandoned uploads.

The check trusts only the bytes in storage. It downloads the original with a size cap,
verifies it in a worker thread, stores the re-encoded copy and a preview, and marks the asset
ready in the same transaction that ends the job. A bad file is rejected with a reason and its
original is deleted. Storage trouble is retried; when the attempts run out the asset is
rejected as ``storage_unavailable`` so the person can upload again, never left pending.

No transaction is open while the task talks to storage or decodes an image.
"""

import logging
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.assets import (
    VALIDATE_POLICY,
    VALIDATE_TASK,
    forget_upload,
    load_upload,
    mark_swept,
    record_ready,
    record_rejected,
    stale_uploads,
)
from adaura.adapters.events import Wakeups
from adaura.adapters.image_processing import ImageChecker, Processed
from adaura.adapters.storage import (
    ObjectMissing,
    ObjectStore,
    ObjectTooLarge,
    StorageError,
    StorageUnavailable,
)
from adaura.adapters.tenancy import business_transaction
from adaura.domain.campaigns.jobs import FailureClass, JobFailure
from adaura.domain.creative.assets import (
    MAX_BYTES,
    REJECTION_MESSAGES,
    AssetStatus,
    RejectionReason,
    Rendition,
    object_key,
    sniff,
)
from adaura.workers.runtime import TaskContext, run_durable

log = logging.getLogger(__name__)
GONE_MESSAGE = "The upload was removed before it could be checked."
RETRY_MESSAGE = "The image could not be checked yet. We will try again."
SWEEP_LIMIT = 200


class _Retry(Exception):
    """Storage failed in a way another attempt may fix."""


async def validate_upload(
    pool: AsyncConnectionPool,
    storage: ObjectStore,
    checker: ImageChecker,
    business_id: UUID,
    job_id: UUID,
    asset_id: UUID,
    wakeups: Wakeups | None = None,
) -> str:
    """Returns 'duplicate', 'retrying', 'gone', 'decided', 'ready' or the rejection reason."""
    result: list[str] = []

    async def reject(ctx: TaskContext, reason: RejectionReason, original_key: str | None) -> None:
        if original_key is not None:
            try:
                await storage.delete([original_key])
            except StorageError as error:
                # The sweep deletes it again later; the decision does not wait for storage.
                log.warning("original of asset %s not deleted: %s", asset_id,
                            type(error).__name__)
        async with ctx.transaction() as conn:
            if not await record_rejected(conn, asset_id, reason):
                await ctx.fail(conn, GONE_MESSAGE, "gone")
                result.append("gone")
                return
            await ctx.fail(conn, REJECTION_MESSAGES[reason], reason.value)
        log.info("asset %s rejected: %s", asset_id, reason.value)
        result.append(reason.value)

    async def check(ctx: TaskContext) -> None:
        async with ctx.transaction() as conn:
            upload = await load_upload(conn, asset_id)
            if upload is None:
                await ctx.fail(conn, GONE_MESSAGE, "gone")
                result.append("gone")
                return
            if upload.status is not AssetStatus.PENDING:
                # Decided by an earlier attempt whose job row was not finished.
                await ctx.succeed(conn)
                result.append("decided")
                return

        try:
            data = await storage.download(upload.original_key, MAX_BYTES)
        except ObjectMissing:
            return await reject(ctx, RejectionReason.MISSING_UPLOAD, None)
        except ObjectTooLarge:
            return await reject(ctx, RejectionReason.TOO_LARGE, upload.original_key)
        except StorageError as error:
            raise _Retry(type(error).__name__) from error

        # The declared type picked the path and the upload header; the bytes must agree.
        if sniff(data[:16]) is not upload.declared:
            return await reject(ctx, RejectionReason.UNSUPPORTED_TYPE, upload.original_key)
        checked = await checker.check(data)
        if not isinstance(checked, Processed):
            return await reject(ctx, checked.reason, upload.original_key)

        clean_key = object_key(business_id, asset_id, Rendition.CLEAN, checked.content_type)
        preview_key = object_key(business_id, asset_id, Rendition.PREVIEW, checked.content_type)
        try:
            await storage.upload(clean_key, checked.clean, checked.content_type.value)
            await storage.upload(preview_key, checked.preview, "image/jpeg")
        except StorageError as error:
            raise _Retry(type(error).__name__) from error

        async with ctx.transaction() as conn:
            if not await record_ready(
                conn, asset_id, content_type=checked.content_type, clean_key=clean_key,
                preview_key=preview_key, byte_size=len(checked.clean), width=checked.width,
                height=checked.height, sha256=checked.sha256,
                original_sha256=checked.original_sha256,
            ):
                await ctx.fail(conn, GONE_MESSAGE, "gone")
                result.append("gone")
                return
            await ctx.succeed(conn)
        result.append("ready")

    async def body(ctx: TaskContext) -> None:
        try:
            await check(ctx)
        except _Retry as trouble:
            log.warning("storage failed while checking asset %s (attempt %s): %s",
                        asset_id, ctx.claim.attempt, trouble)
            if ctx.claim.attempt < ctx.claim.max_attempts:
                raise JobFailure(FailureClass.TRANSIENT, "storage_unavailable",
                                 RETRY_MESSAGE) from None
            await reject(ctx, RejectionReason.STORAGE_UNAVAILABLE, None)

    outcome = await run_durable(pool, business_id, job_id, VALIDATE_TASK, VALIDATE_POLICY, body,
                                wakeups=wakeups)
    return result[0] if result else outcome


async def sweep_uploads(pool: AsyncConnectionPool, storage: ObjectStore,
                        limit: int = SWEEP_LIMIT) -> dict[str, int]:
    """Scheduler tick. Deletes the stored original of every upload that was never completed
    within a day and forgets the upload; deletes the original of a rejected upload once more
    after its signed link can no longer be used, so a late upload does not stay behind.
    Safe to repeat: a row is touched only after storage confirmed the delete."""
    counts = {"forgotten": 0, "swept": 0, "errors": 0}
    for upload in await stale_uploads(pool, limit):
        try:
            await storage.delete([upload.original_key])
            async with business_transaction(pool, upload.business_id) as conn:
                if upload.status is AssetStatus.PENDING:
                    await forget_upload(conn, upload.asset_id)
                    counts["forgotten"] += 1
                else:
                    await mark_swept(conn, upload.asset_id)
                    counts["swept"] += 1
        except StorageUnavailable:
            counts["errors"] += 1
            break  # storage is down; the next tick starts again
        except Exception as error:  # noqa: BLE001 -- one bad row must not stop the sweep
            log.warning("sweep of asset %s failed: %s", upload.asset_id, type(error).__name__)
            counts["errors"] += 1
    if counts["forgotten"] or counts["swept"] or counts["errors"]:
        log.info("upload sweep: %s", counts)
    return counts
