"""Generate a model image or a fitting (FR-042, D2, D35), and the ticks that clean up after
work that died.

Both tasks share one flow:

1. Load the row. If this job already stored its image, go to step 6.
2. Recheck before any cost: the credit hold exists, the business is writable, the daily AI
   caps allow a call, and (for a fitting) the inputs still match. A refusal fails the job,
   releases the hold and charges nothing.
3. Download the checked copies of the input images.
4. Call the image model, then write one usage row whatever the outcome.
5. Re-check the first valid image with the same code as an upload, store its clean copy and
   preview under ``g/``, and record the generated asset. The asset ID comes from the job ID,
   so a rerun writes the same paths.
6. In one transaction: finish the row with that asset, charge the hold in full and end the
   job. A fitting whose inputs moved during the call is delivered as ``superseded`` and
   charged, because the image was made.

Rate limits, timeouts and outages are retried. A refusal, an unusable image, or the last
failed attempt ends the row as ``failed`` with a reason, releases the hold and charges nothing.
No transaction is open during a storage call, the model call or image work.
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID, uuid5

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.image import (
    PROMPT_VERSIONS,
    ImageModel,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    InputImage,
    model_detail,
)
from adaura.adapters.ai_usage import (
    Stopwatch,
    UsageMeter,
    UsageRecord,
    model_that_answered,
    outcome_of,
    spend_today,
)
from adaura.adapters.assets import (
    generated_asset,
    mark_removed,
    record_generated,
    stored_files,
)
from adaura.adapters.brand_context import brand_version
from adaura.adapters.credits import orphaned_reservations, reserve_credits, settle_credits
from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.events import Wakeups
from adaura.adapters.fittings import (
    FITTING_TASK,
    fail_fitting,
    finish_fitting,
    fitting_credit_key,
    load_fitting,
    load_inputs,
)
from adaura.adapters.generations import close_orphaned_set
from adaura.adapters.image_processing import ImageChecker, Processed, main_colour, working_copy
from adaura.adapters.item_operations import close_orphaned_operation
from adaura.adapters.models import (
    CREATIVE_POLICY,
    MODEL_TASK,
    fail_model,
    finish_model,
    load_model,
    mark_files_removed,
    model_credit_key,
    models_to_purge,
    orphaned_generations,
)
from adaura.adapters.quotes import FITTING_OPERATION, MODEL_OPERATION
from adaura.adapters.storage import ObjectMissing, ObjectStore, StorageError, StorageUnavailable
from adaura.adapters.tenancy import business_transaction
from adaura.domain.billing.spend_guard import Caps, check
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, should_retry
from adaura.domain.creative.assets import MAX_BYTES, AssetKind, Rendition, object_key
from adaura.domain.creative.fitting import FittingStatus
from adaura.domain.creative.models import (
    FAILURE_MESSAGES,
    POSE_TEXT,
    ModelStatus,
    failure_message,
)
from adaura.workers.backups import Lineup, ask, under_caps
from adaura.workers.runtime import LeaseLost, TaskContext, run_durable

log = logging.getLogger(__name__)
GONE_MESSAGE = "This was removed before it could be generated."
MODEL_READY = "The model is ready."
FITTING_READY = "The fitting is ready to review."
FITTING_SUPERSEDED = ("The fitting was generated, but the model or the main product image "
                      "changed meanwhile. Request a new fitting.")
RETRY_MESSAGE = "The image could not be generated yet. We will try again."
RECONCILE_LIMIT = 200
PURGE_LIMIT = 100


def generated_asset_id(job_id: UUID) -> UUID:
    """One image per job, at paths a rerun can find again."""
    return uuid5(job_id, "generated")


def seed_of(job_id: UUID) -> int:
    """The same seed on every attempt of a job, inside the range providers accept."""
    return int.from_bytes(job_id.bytes[:4], "big") & 0x7FFFFFFF


def _stop(code: str) -> JobFailure:
    """A failure another attempt cannot fix."""
    return JobFailure(FailureClass.INVALID_INPUT, code, failure_message(code) or code)


def _later(code: str) -> JobFailure:
    return JobFailure(FailureClass.TRANSIENT, code, RETRY_MESSAGE)


# The label of the product photo among a fitting's inputs.
GARMENT = "garment"


@dataclass(frozen=True)
class _Brief:
    """What the image model is asked for: fixed text, the business's text, the input assets."""

    detail: str
    data: dict[str, str]
    # (label, asset ID) in the order the prompt refers to them.
    inputs: tuple[tuple[str, UUID], ...]


class _Subject:
    """The row a job generates for. Each method runs inside the caller's transaction."""

    business_id: UUID
    purpose: ImagePurpose
    operation: str
    credit_key: str

    async def generating(self, conn: AsyncConnection) -> bool | None:
        """None when the row is gone; False when an attempt already finished it."""
        raise NotImplementedError

    async def brief(self, conn: AsyncConnection) -> _Brief | None:
        """None when the inputs no longer match what was requested."""
        raise NotImplementedError

    async def finish(self, conn: AsyncConnection, asset_id: UUID, model: str,
                     prompt_version: str) -> str | None:
        """Deliver the image. The message for the member, or None when the row is gone."""
        raise NotImplementedError

    async def fail(self, conn: AsyncConnection, code: str) -> None:
        raise NotImplementedError


class _ModelSubject(_Subject):
    purpose = ImagePurpose.MODEL
    operation = MODEL_OPERATION

    def __init__(self, business_id: UUID, job_id: UUID, model_id: UUID) -> None:
        self.business_id = business_id
        self.model_id = model_id
        self.credit_key = model_credit_key(job_id)

    async def generating(self, conn: AsyncConnection) -> bool | None:
        model = await load_model(conn, self.business_id, self.model_id)
        return None if model is None else model.status is ModelStatus.GENERATING

    async def brief(self, conn: AsyncConnection) -> _Brief | None:
        model = await load_model(conn, self.business_id, self.model_id)
        if model is None or model.description is None:
            return None
        described = model.description
        _, brand = await brand_version(conn, self.business_id)
        # Who the model is where the member does not say: someone from the brand's market. The
        # audience is left out beside an appearance, which it could contradict.
        values = {"appearance": described.appearance, "direction": described.direction,
                  "place": brand.get("primary_market"),
                  "audience": None if described.appearance else brand.get("target_audience")}
        return _Brief(model_detail(POSE_TEXT[described.pose], bool(described.appearance)),
                      {name: str(value) for name, value in values.items() if value}, ())

    async def finish(self, conn: AsyncConnection, asset_id: UUID, model: str,
                     prompt_version: str) -> str | None:
        done = await finish_model(conn, self.model_id, asset_id=asset_id, model=model,
                                  prompt_version=prompt_version)
        return MODEL_READY if done else None

    async def fail(self, conn: AsyncConnection, code: str) -> None:
        await fail_model(conn, self.model_id, code)


class _FittingSubject(_Subject):
    purpose = ImagePurpose.FITTING
    operation = FITTING_OPERATION

    def __init__(self, business_id: UUID, job_id: UUID, fitting_id: UUID) -> None:
        self.business_id = business_id
        self.fitting_id = fitting_id
        self.credit_key = fitting_credit_key(job_id)

    async def generating(self, conn: AsyncConnection) -> bool | None:
        fitting = await load_fitting(conn, self.business_id, self.fitting_id)
        return None if fitting is None else fitting.status is FittingStatus.GENERATING

    async def _current(self, conn: AsyncConnection, lock: bool = False) -> bool | None:
        """Whether the fitting still matches its campaign. None when the fitting is gone."""
        fitting = await load_fitting(conn, self.business_id, self.fitting_id)
        if fitting is None:
            return None
        inputs = await load_inputs(conn, self.business_id, fitting.campaign_id, lock=lock)
        return (inputs is not None and inputs.editable
                and inputs.fingerprint == fitting.input_fingerprint)

    async def brief(self, conn: AsyncConnection) -> _Brief | None:
        if not await self._current(conn):
            return None
        fitting = await load_fitting(conn, self.business_id, self.fitting_id)
        assert fitting is not None
        model = await load_model(conn, self.business_id, fitting.model_id)
        assert model is not None and model.asset_id is not None
        cursor = await conn.execute(
            "select product_name, product_description from adaura.campaigns"
            " where business_id = %s and id = %s",
            (self.business_id, fitting.campaign_id),
        )
        row = await cursor.fetchone()
        data = {"product_name": row[0]} if row and row[0] else {}
        if row and row[1]:
            data["product_description"] = row[1]
        return _Brief("", data, (("model", model.asset_id), (GARMENT, fitting.product_asset_id)))

    async def finish(self, conn: AsyncConnection, asset_id: UUID, model: str,
                     prompt_version: str) -> str | None:
        # The campaign row is locked first, as every API change to the inputs does: either
        # that change sees this result and supersedes it, or this sees the change.
        current = await self._current(conn, lock=True)
        if current is None:
            return None
        status = FittingStatus.GENERATED if current else FittingStatus.SUPERSEDED
        done = await finish_fitting(conn, self.fitting_id, status=status, asset_id=asset_id,
                                    model=model, prompt_version=prompt_version)
        if not done:
            return None
        return FITTING_READY if current else FITTING_SUPERSEDED

    async def fail(self, conn: AsyncConnection, code: str) -> None:
        await fail_fitting(conn, self.fitting_id, code)


class CreativeRuntime:
    def __init__(self, pool: AsyncConnectionPool, fashion_models: Lineup[ImageModel],
                 fitting_models: Lineup[ImageModel], storage: ObjectStore,
                 checker: ImageChecker, caps: Caps, meter: UsageMeter,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self.pool = pool
        self.image_models = {ImagePurpose.MODEL: fashion_models,
                             ImagePurpose.FITTING: fitting_models}
        self.storage = storage
        self.checker = checker
        self.caps = caps
        self.meter = meter
        self.clock = clock

    async def generate_model(self, business_id: UUID, job_id: UUID, model_id: UUID,
                             wakeups: Wakeups | None = None) -> str:
        return await self._run(business_id, job_id, MODEL_TASK,
                               _ModelSubject(business_id, job_id, model_id), wakeups)

    async def generate_fitting(self, business_id: UUID, job_id: UUID, fitting_id: UUID,
                               wakeups: Wakeups | None = None) -> str:
        return await self._run(business_id, job_id, FITTING_TASK,
                               _FittingSubject(business_id, job_id, fitting_id), wakeups)

    async def _run(self, business_id: UUID, job_id: UUID, task_name: str, subject: _Subject,
                   wakeups: Wakeups | None) -> str:
        """Returns the runtime outcome, or 'gone' or 'decided' for a row that needed no work."""
        result: list[str] = []

        async def body(ctx: TaskContext) -> None:
            try:
                note = await self._work(ctx, subject)
                if note is not None:
                    result.append(note)
            except LeaseLost:
                raise
            except JobFailure as failure:
                if should_retry(CREATIVE_POLICY, failure.failure, ctx.claim.attempt):
                    raise
                await self._give_up(ctx, subject, failure.code)
            except Exception as error:  # noqa: BLE001 -- retried, or recorded on the last attempt
                log.error("creative job %s raised %s", job_id, type(error).__name__,
                          exc_info=error)
                if should_retry(CREATIVE_POLICY, FailureClass.TRANSIENT, ctx.claim.attempt):
                    raise _later("unexpected_error") from error
                await self._give_up(ctx, subject, "attempts_exhausted")

        outcome = await run_durable(self.pool, business_id, job_id, task_name, CREATIVE_POLICY,
                                    body, wakeups=wakeups)
        return result[0] if result else outcome

    async def _release(self, conn: AsyncConnection, subject: _Subject) -> None:
        """Give the whole hold back. Settling is once-only, so a repeat changes nothing."""
        hold = await reserve_credits(conn, subject.credit_key, subject.operation)
        if hold is not None and hold.status == "held":
            await settle_credits(conn, hold.id, 0)

    async def _give_up(self, ctx: TaskContext, subject: _Subject, code: str) -> None:
        async with ctx.transaction() as conn:
            await subject.fail(conn, code)
            await self._release(conn, subject)
            await ctx.fail(conn, failure_message(code) or FAILURE_MESSAGES["attempts_exhausted"],
                           code)
        log.info("creative job %s failed: %s", ctx.claim.job_id, code)

    async def _work(self, ctx: TaskContext, subject: _Subject) -> str | None:
        job_id, business_id = ctx.claim.job_id, ctx.business_id
        async with ctx.transaction() as conn:
            generating = await subject.generating(conn)
            if generating is None:
                await self._release(conn, subject)
                await ctx.fail(conn, GONE_MESSAGE, "gone")
                return "gone"
            if not generating:
                # Finished by an attempt whose own job write did not land.
                await ctx.succeed(conn)
                return "decided"
            asset_id = await generated_asset(conn, business_id, job_id)
            brief, answered = None, None
            if asset_id is None:
                brief = await self._admit(conn, subject)
            else:
                answered = await model_that_answered(conn, job_id)

        model = answered or self.image_models[subject.purpose].first.model
        prompt_version = PROMPT_VERSIONS[subject.purpose]
        if asset_id is None:
            assert brief is not None
            request = ImageRequest(subject.purpose, brief.detail, brief.data,
                                   await self._download(business_id, brief), seed_of(job_id))
            image, model, prompt_version = await self._generate(ctx, subject, request)
            asset_id = await self._store(ctx, image)

        async with ctx.transaction() as conn:
            message = await subject.finish(conn, asset_id, model, prompt_version)
            if message is None:
                await self._release(conn, subject)
                await ctx.fail(conn, GONE_MESSAGE, "gone")
                return "gone"
            hold = await reserve_credits(conn, subject.credit_key, subject.operation)
            if hold is not None and hold.status == "held":
                await settle_credits(conn, hold.id, hold.quoted_credits)
            await ctx.succeed(conn, message)
        return None

    async def _admit(self, conn: AsyncConnection, subject: _Subject) -> _Brief:
        """The checks before any cost. Raises the reason as a failure no retry can fix."""
        hold = await reserve_credits(conn, subject.credit_key, subject.operation)
        if hold is not None and hold.status != "held":
            raise _stop("attempts_exhausted")  # the hold was released; never work unpaid
        if not (await current_entitlement(conn)).writable:
            raise _stop("read_only")
        verdict = check(await spend_today(conn), self.caps, self.clock())
        if not verdict.allowed:
            assert verdict.code is not None
            if verdict.code == "ai_paused":
                log.error("ai_global_cap_reached business=%s operation=%s",
                          subject.business_id, subject.operation)
            raise _stop(verdict.code)
        brief = await subject.brief(conn)
        if brief is None:
            raise _stop("inputs_changed")
        return brief

    async def _download(self, business_id: UUID, brief: _Brief) -> tuple[InputImage, ...]:
        images: list[InputImage] = []
        for label, asset_id in brief.inputs:
            async with business_transaction(self.pool, business_id) as conn:
                files = await stored_files(conn, asset_id)
            if (files is None or files.removed or files.clean_key is None
                    or files.content_type is None):
                raise _stop("inputs_changed")
            try:
                data = await self.storage.download(files.clean_key, MAX_BYTES)
            except ObjectMissing as error:
                raise _stop("inputs_changed") from error
            except StorageError as error:
                raise _later("storage_unavailable") from error
            # The model gets a reduced copy: a full-size upload costs tokens and memory.
            try:
                reduced, content_type = await self.checker.run(working_copy, data)
            except OSError as error:  # a stored file that is no longer a picture
                raise _stop("inputs_changed") from error
            colour = (await self.checker.run(main_colour, reduced) if label == GARMENT
                      else None)
            images.append(InputImage(label, reduced, content_type, colour))
        return tuple(images)

    async def _generate(self, ctx: TaskContext, subject: _Subject,
                        request: ImageRequest) -> tuple[Processed, str, str]:
        """One picture, from a backup model when the first cannot answer."""
        return await ask(
            self.image_models[request.purpose],
            lambda image_model: self._call(ctx, subject, image_model, request),
            under_caps(self.pool, ctx.business_id, self.caps, self.clock))

    async def _call(self, ctx: TaskContext, subject: _Subject, image_model: ImageModel,
                    request: ImageRequest) -> tuple[Processed, str, str]:
        """One model call and one usage row. Returns the first image that passes the same
        check as an upload; the rest are dropped and never stored."""
        watch = Stopwatch()

        async def meter(code: str | None, images: int = 0, tokens: tuple[int, int] = (0, 0),
                        model: str | None = None) -> None:
            await self.meter.record(ctx.business_id, UsageRecord(
                job_id=ctx.claim.job_id, operation_key=subject.credit_key, capability="image",
                provider=image_model.provider, model=model or image_model.model,
                outcome=outcome_of(code), latency_ms=watch.elapsed_ms(),
                input_tokens=tokens[0], output_tokens=tokens[1], image_count=images,
                attempt=ctx.claim.attempt))

        try:
            result = await image_model.generate(request)
        except ImageModelError as error:
            if error.code != "generation_unavailable":  # switched off: no call was made
                await meter(error.code, tokens=(error.input_tokens, error.output_tokens))
            if not error.passing:
                raise _stop(error.code) from error
            raise JobFailure(error.failure, error.code,
                             failure_message(error.code) or error.message) from error
        except Exception:
            await meter("unexpected_error")
            raise
        chosen: Processed | None = None
        # No image at all reads as a refusal; images that all fail the check are bad output.
        code: str | None = "model_refused" if not result.images else "model_output_invalid"
        try:
            for image in result.images:
                checked = await self.checker.check(image.data)
                if isinstance(checked, Processed):
                    chosen, code = checked, None
                    break
        finally:
            await meter(code, images=len(result.images),
                        tokens=(result.input_tokens, result.output_tokens), model=result.model)
        if chosen is None:
            assert code is not None
            raise _stop(code)
        return chosen, result.model, result.prompt_version

    async def _store(self, ctx: TaskContext, image: Processed) -> UUID:
        asset_id = generated_asset_id(ctx.claim.job_id)
        clean_key = object_key(ctx.business_id, asset_id, Rendition.CLEAN, image.content_type,
                               AssetKind.GENERATED)
        preview_key = object_key(ctx.business_id, asset_id, Rendition.PREVIEW,
                                 image.content_type, AssetKind.GENERATED)
        try:
            await self.storage.upload(clean_key, image.clean, image.content_type.value)
            await self.storage.upload(preview_key, image.preview, "image/jpeg")
        except StorageError as error:
            raise _later("storage_unavailable") from error
        # Recorded at once, in its own transaction: an attempt that dies after this point is
        # continued by the next one without another model call.
        async with ctx.transaction() as conn:
            await record_generated(
                conn, ctx.business_id, asset_id, ctx.claim.job_id,
                content_type=image.content_type, clean_key=clean_key, preview_key=preview_key,
                byte_size=len(image.clean), width=image.width, height=image.height,
                sha256=image.sha256)
        return asset_id


# Scheduler ticks ---------------------------------------------------------------------------


async def reconcile_reservations(pool: AsyncConnectionPool,
                                 limit: int = RECONCILE_LIMIT) -> dict[str, int]:
    """Clean up after a worker that died for good. A model, fitting, generation set or item
    action still in progress although its job failed is ended, and a credit hold whose job
    failed more than five minutes ago is released in full. Only failed jobs are looked at, and
    a failed job is final, so a hold whose job is queued, running, retrying or succeeded is
    never touched. Safe to repeat: every write is conditional and settling happens once."""
    counts = {"generations": 0, "holds": 0, "errors": 0}
    for orphan in await orphaned_generations(pool, limit):
        try:
            if orphan.subject == "set":
                # Closed from what it delivered: those slots stay charged, the rest is
                # released and the campaign leaves ``generating``.
                await close_orphaned_set(pool, orphan.business_id, orphan.subject_id)
            elif orphan.subject == "operation":
                # The item is free to be worked on again and its hold goes back.
                await close_orphaned_operation(pool, orphan.business_id, orphan.subject_id)
            else:
                async with business_transaction(pool, orphan.business_id) as conn:
                    if orphan.subject == "model":
                        await fail_model(conn, orphan.subject_id, "attempts_exhausted")
                    else:
                        await fail_fitting(conn, orphan.subject_id, "attempts_exhausted")
            counts["generations"] += 1
        except Exception as error:  # noqa: BLE001 -- one bad row must not stop the sweep
            log.warning("orphaned %s %s not failed: %s", orphan.subject, orphan.subject_id,
                        type(error).__name__)
            counts["errors"] += 1
    for business_id, reservation_id in await orphaned_reservations(pool, limit):
        try:
            async with business_transaction(pool, business_id) as conn:
                await settle_credits(conn, reservation_id, 0)
            counts["holds"] += 1
        except Exception as error:  # noqa: BLE001
            log.warning("orphaned hold %s not released: %s", reservation_id,
                        type(error).__name__)
            counts["errors"] += 1
    if any(counts.values()):
        log.info("reservation reconcile: %s", counts)
    return counts


async def purge_archived_models(pool: AsyncConnectionPool, storage: ObjectStore,
                                limit: int = PURGE_LIMIT) -> dict[str, int]:
    """Delete the files of models archived more than 30 days ago (D35) and mark the asset
    removed. Fittings made with the model are campaign content and are kept. A row is touched
    only after storage confirmed the delete, so a repeat finishes what an earlier pass began."""
    counts = {"purged": 0, "errors": 0}
    for target in await models_to_purge(pool, limit):
        try:
            async with business_transaction(pool, target.business_id) as conn:
                files = await stored_files(conn, target.asset_id)
            if files is not None and not files.removed:
                await storage.delete(files.keys)
            async with business_transaction(pool, target.business_id) as conn:
                await mark_removed(conn, target.asset_id)
                await mark_files_removed(conn, target.model_id)
            counts["purged"] += 1
        except StorageUnavailable:
            counts["errors"] += 1
            break  # storage is down; the next tick starts again
        except Exception as error:  # noqa: BLE001 -- one bad row must not stop the purge
            log.warning("purge of model %s failed: %s", target.model_id, type(error).__name__)
            counts["errors"] += 1
    if any(counts.values()):
        log.info("model purge: %s", counts)
    return counts
