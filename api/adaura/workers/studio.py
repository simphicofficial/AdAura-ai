"""Finish a studio action on one item (FR-049, FR-050, FR-062 to FR-065; D38, D43).

Two tasks share one runner. ``adaura.creative.item_generate`` serves the paid works, which
call a model; ``adaura.creative.item_render`` serves the free ones, which only draw, copy or
check. One attempt of either job:

1. Read the operation with its campaign, set and item, and recheck before any cost: the
   business is writable, the set still matches the campaign, the item still shows the version
   the member was looking at, the hold is still held and the daily caps allow a call.
2. Make the result with no transaction open. Each kind of work has one maker
   (``workers/studio_makers.py``).
3. In one transaction, with the campaign, set and item locked in that order: recheck, store
   the picture and the version, show it, charge the hold, end the operation and end the job.

A paid work has two counted model calls. A refusal, an unusable result, a picture that did
not change or a near-copy uses one; the next call is told what was wrong. A rate limit, a
timeout or an outage does not: the call is given back and the job is retried with backoff.
A failed action charges nothing and leaves the item exactly as it was.

What must stay true:

* The version, its being shown, the charge and the operation's end are one transaction, so
  an item never shows a picture that was not paid for, and nothing is paid for twice.
* Crop and overlay are drawn again from the source picture with the crop and overlays the
  item shows now, so drawing twice never stacks.
* A paid picture is clean: it does not carry the crop or overlays of the one it replaces.
"""

import asyncio
import contextlib
import logging
from uuid import UUID, uuid5

from psycopg import AsyncConnection

from adaura.adapters.ai.copy import CopyWriter
from adaura.adapters.ai.image import (
    ImageModel,
)
from adaura.adapters.assets import record_generated
from adaura.adapters.content_state import content_approved
from adaura.adapters.credits import find_hold, settle_credits
from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.events import Wakeups
from adaura.adapters.generations import (
    SetWork,
    delivered_hashes,
    insert_check,
    insert_version,
    load_work,
    show_version,
    version_by_key,
)
from adaura.adapters.item_operations import (
    Operation,
    count_call,
    fail_operation,
    finish_operation,
    uncount_call,
)
from adaura.adapters.jobs import record_progress
from adaura.adapters.reviews import queue_missing_reviews
from adaura.adapters.studio import (
    ITEM_POLICY,
    ItemJob,
    accent_of,
    load_item_job,
    other_hashes,
    sibling_texts,
)
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, should_retry
from adaura.domain.creative.generation import (
    distinct,
    failure_message,
)
from adaura.domain.creative.studio import (
    ATTEMPTS,
    ORIGINS,
    WORKS,
    Work,
    operation_key,
)
from adaura.workers.backups import Lineup
from adaura.workers.creative_calls import (
    FINAL,
    RETRY_MESSAGE,
    TRANSIENT,
    Calls,
    Miss,
    stop,
)
from adaura.workers.runtime import LeaseLost, TaskContext, run_durable
from adaura.workers.studio_makers import Facts, Made, Makers

log = logging.getLogger(__name__)

GONE_MESSAGE = "This was removed before it could be finished."
FALLBACK_MESSAGE = "This could not be finished."
WITHDRAWN = "The selected content changed, so its approval was withdrawn. Approve it again."
# The most model calls one attempt makes, each perhaps followed by its backups.
CALLS = 2
# Works whose result a model made: these are compared with the other pictures of the set.
_MODEL_PICTURES = frozenset({Work.NEW_VISUAL, Work.EDIT_VISUAL})


def item_asset_id(job_id: UUID, attempt: int) -> UUID:
    """One picture per job and counted call, at paths a rerun writes again."""
    return uuid5(job_id, f"item:{attempt}")


class StudioRuntime:
    """Process-wide dependencies of the two item tasks. ``edit_models`` may be different
    models from the ones that make new pictures (``ADAURA_AI_EDIT``)."""

    def __init__(self, calls: Calls, image_models: Lineup[ImageModel],
                 edit_models: Lineup[ImageModel], copy_writers: Lineup[CopyWriter],
                 attempt_timeout: float | None = None) -> None:
        self.calls = calls
        self.makers = Makers(calls, image_models, edit_models, copy_writers)
        self.attempt_timeout = attempt_timeout or max(
            models.attempt_limit(CALLS) for models in (image_models, edit_models, copy_writers))

    async def run(self, business_id: UUID, job_id: UUID, task_name: str,
                  wakeups: Wakeups | None = None) -> str:
        """Returns the runtime outcome ('succeeded', 'failed', 'retrying', 'duplicate' …)."""

        async def body(ctx: TaskContext) -> None:
            try:
                await asyncio.wait_for(self._work(ctx), self.attempt_timeout)
            except LeaseLost:
                raise
            except Exception as error:  # noqa: BLE001 -- classified, retried or recorded below
                failure = _failure(error, job_id)
                if should_retry(ITEM_POLICY, failure.failure, ctx.claim.attempt):
                    raise failure from error
                async with ctx.transaction() as conn:
                    job = await load_item_job(conn, business_id, job_id)
                    await self._end(ctx, conn, job.operation if job else None, failure.code)

        return await run_durable(self.calls.pool, business_id, job_id, task_name, ITEM_POLICY,
                                 body, wakeups=wakeups)

    # One attempt -------------------------------------------------------------------------

    async def _work(self, ctx: TaskContext) -> None:
        job_id, business_id = ctx.claim.job_id, ctx.business_id
        last: Miss | None = None
        while True:
            async with ctx.transaction() as conn:
                job = await load_item_job(conn, business_id, job_id)
                if job is None:
                    await self._end(ctx, conn, None, "gone")
                    return
                operation = job.operation
                if not operation.running:
                    # Ended by an attempt whose own job write did not land, or by the
                    # reconciler. Nothing more is made or charged.
                    await self._end(ctx, conn, operation, operation.failure_code)
                    return
                refusal = job.blocker or await self._refusal(conn, job, last)
                if refusal is not None:
                    await self._end(ctx, conn, operation, refusal)
                    return
                spec = WORKS[job.work]
                attempt = 0
                if spec.paid:
                    # Counted before the call: a crash mid-call errs toward fewer calls.
                    counted = await count_call(conn, operation.id)
                    assert counted is not None  # ``_refusal`` saw a call left, under no race
                    attempt = counted
                facts = await self._facts(conn, job)
                if attempt <= 1:
                    await record_progress(conn, job_id, "item_started",
                                          message=f"{spec.description}.")
            try:
                made = await self.makers.make(job, facts, attempt, last)
                await self._store(ctx, job, made, attempt)
                return
            except Miss as miss:
                if not spec.paid:
                    raise stop(miss.code) from miss
                last = miss
            except (JobFailure, asyncio.CancelledError) as error:
                if spec.paid and (isinstance(error, asyncio.CancelledError)
                                  or error.failure in TRANSIENT):
                    # An outage is not the action's fault: give the call back.
                    with contextlib.suppress(Exception):
                        await asyncio.shield(self._uncount(business_id, operation.id))
                raise

    async def _refusal(self, conn: AsyncConnection, job: ItemJob,
                       last: Miss | None) -> str | None:
        """Why no work may be done now, beyond what the operation's own rows say."""
        if not (await current_entitlement(conn)).writable:
            return "read_only"
        if not WORKS[job.work].paid:
            return None
        hold = await find_hold(conn, operation_key(job.operation.job_id))
        # The request makes the job and its hold in one transaction, so no hold means the
        # rate is zero. A hold that was released pays for nothing.
        if hold is not None and hold.status != "held":
            return "attempts_exhausted"
        if last is not None and last.code in FINAL:
            return last.code
        if job.operation.attempts >= ATTEMPTS:
            return last.code if last else "attempts_exhausted"
        return await self.calls.capped(conn, job.operation.business_id)

    async def _facts(self, conn: AsyncConnection, job: ItemJob) -> Facts:
        assert job.set is not None and job.item is not None
        business_id, work = job.operation.business_id, job.work
        set_work: SetWork | None = None
        if work in (Work.NEW_VISUAL, Work.WRITE_COPY):
            set_work = await load_work(conn, business_id, job.set)
            if set_work is None:
                raise stop("inputs_changed")
        return Facts(
            work=set_work,
            accent=(await accent_of(conn, business_id, job.operation.campaign_id)
                    if job.shown.asset_id is not None else None),
            hashes=await self._hashes(conn, job),
            texts=(tuple(await sibling_texts(conn, business_id, job.set.id, job.item.id))
                   if work is Work.WRITE_COPY else ()))

    async def _hashes(self, conn: AsyncConnection, job: ItemJob) -> tuple[str, ...]:
        """The pictures a model-made result must differ from. A new picture differs from
        every picture of the set, its own earlier versions included; an edit resembles its
        own item by design, so it is compared with the other items only."""
        business_id, work = job.operation.business_id, job.work
        if work is Work.NEW_VISUAL:
            return tuple(await delivered_hashes(conn, business_id, job.operation.set_id))
        if work is Work.EDIT_VISUAL:
            return tuple(await other_hashes(conn, business_id, job.operation.set_id,
                                            job.operation.item_id))
        return ()

    async def _uncount(self, business_id: UUID, operation_id: UUID) -> None:
        async with self.calls.transaction(business_id) as conn:
            await uncount_call(conn, operation_id)

    # Ending ------------------------------------------------------------------------------

    async def _end(self, ctx: TaskContext, conn: AsyncConnection, operation: Operation | None,
                   code: str | None) -> None:
        """End the job for an operation that made nothing this time: failed with ``code``,
        or, with no code, already done by an earlier attempt. Any hold still held goes back."""
        job_id = ctx.claim.job_id
        if code is not None and operation is not None and await fail_operation(
                conn, operation.id, code):
            await record_progress(conn, job_id, "item_failed", outcome=code,
                                  message=failure_message(code))
        hold = await find_hold(conn, operation_key(job_id))
        if hold is not None and hold.status == "held":
            await settle_credits(conn, hold.id, 0)
        if code is None:
            await ctx.succeed(conn)
        else:
            await ctx.fail(conn, GONE_MESSAGE if code == "gone"
                           else failure_message(code) or FALLBACK_MESSAGE, code)
            log.info("item job %s failed: %s", job_id, code)

    async def _store(self, ctx: TaskContext, job: ItemJob, made: Made, attempt: int) -> None:
        """Store what was made and show it, or end the operation when the item moved on while
        it was being made. Raises ``Miss`` when another picture got there first."""
        job_id, business_id = ctx.claim.job_id, ctx.business_id
        key, spec = operation_key(job_id), WORKS[job.work]
        asset_id: UUID | None = None
        keys: tuple[str, str] | None = None
        if made.image is not None:
            asset_id = item_asset_id(job_id, attempt)
            keys = await self.calls.upload(business_id, asset_id, made.image)
        stored = clash = False
        async with ctx.transaction() as conn:
            fresh = await load_item_job(conn, business_id, job_id, lock=True)
            blocker = "gone" if fresh is None else fresh.blocker
            if fresh is not None and not fresh.operation.running:
                await self._end(ctx, conn, fresh.operation, fresh.operation.failure_code)
            elif fresh is None or blocker is not None:
                await self._end(ctx, conn, fresh.operation if fresh else None, blocker)
            elif (made.phash is not None and job.work in _MODEL_PICTURES and not distinct(
                    made.phash, await self._hashes(conn, fresh), made.source_hash)):
                # Under the campaign's lock: of two pictures finishing together that look
                # alike, the second sees the first and is turned away.
                clash = True
            else:
                assert fresh.item is not None
                if made.image is not None and asset_id is not None and keys is not None:
                    image = made.image
                    await record_generated(
                        conn, business_id, asset_id, job_id, content_type=image.content_type,
                        clean_key=keys[0], preview_key=keys[1], byte_size=len(image.clean),
                        width=image.width, height=image.height, sha256=image.sha256,
                        output_slot=attempt)
                version_id = await insert_version(
                    conn, business_id, fresh.item.id, origin=ORIGINS[fresh.operation.action],
                    operation_key=key, job_id=job_id, model=made.model,
                    prompt_version=made.prompt_version, asset_id=asset_id, phash=made.phash,
                    width=made.image.width if made.image else None,
                    height=made.image.height if made.image else None, aspect=made.aspect,
                    copy=made.copy.to_document() if made.copy else None,
                    overlays=made.overlays, crop=made.crop,
                    parent_version_id=made.parent_version_id)
                if version_id is None:
                    existing = await version_by_key(conn, business_id, key)
                    assert existing is not None
                    version_id = existing.id
                else:
                    await insert_check(conn, business_id, version_id, made.outcome,
                                       made.findings)
                campaign_id = fresh.operation.campaign_id
                approved = await content_approved(conn, business_id, campaign_id)
                shown = await show_version(conn, fresh.item.id, version_id,
                                           fresh.operation.base_version_id)
                assert shown  # the item is locked and still showed the base version
                # The new version is reviewed like every other one (FR-069). If the item
                # was selected, the database has moved the selection to it and withdrawn a
                # standing approval; the event tells the screen to ask again.
                await queue_missing_reviews(conn, business_id, campaign_id,
                                            item_ids=[fresh.item.id])
                if approved and not await content_approved(conn, business_id, campaign_id):
                    await record_progress(conn, job_id, "approval_withdrawn",
                                          outcome="withdrawn", message=WITHDRAWN)
                hold = await find_hold(conn, key)
                if hold is not None and hold.status == "held":
                    await settle_credits(conn, hold.id, hold.quoted_credits)
                await finish_operation(conn, fresh.operation.id, version_id)
                await record_progress(conn, job_id, "item_ready", outcome="ready",
                                      message=spec.done)
                await ctx.succeed(conn, spec.done)
                stored = True
        if keys is not None and not stored:
            await self.calls.discard(keys)
        if clash:
            raise Miss("not_distinct")


def _failure(error: BaseException, job_id: UUID) -> JobFailure:
    if isinstance(error, JobFailure):
        return error
    if isinstance(error, TimeoutError):
        # The time limit for one attempt is handled like an outage.
        return JobFailure(FailureClass.TRANSIENT, "timed_out", RETRY_MESSAGE)
    log.error("item job %s raised %s", job_id, type(error).__name__, exc_info=error)
    return JobFailure(FailureClass.TRANSIENT, "unexpected_error", RETRY_MESSAGE)


__all__ = ["StudioRuntime", "item_asset_id"]
