"""Generate a set of visuals and copy, and draw an overlay on a visual (FR-041, FR-043 to
FR-061; D34, D36).

``adaura.creative.generate_set`` serves a new set and "retry missing". One attempt of a job:

1. Load the set. A set that is gone, runs under another job or is already closed needs no
   work.
2. Run the job's graph thread: ``prepare`` rechecks before any cost (the business is writable
   and the campaign still matches the set), then one branch per pending visual slot and one
   for the text run side by side.
3. Close the set: slots that are still pending are marked failed, the outcome and the
   campaign's stage are set, every hold still held is released and the job ends, all in one
   transaction.

A visual slot is charged in the transaction that stores its picture, so a slot is paid for
exactly when it exists. Each slot has two counted model calls: a refusal, an unusable picture
or a near-copy uses one. A rate limit, a timeout or an outage does not: the branch raises, the
job is retried with backoff, and the graph reruns only the branches that did not finish. On
the last attempt the unfinished slots are marked failed with the reason and the set still
closes with whatever was delivered.

No transaction is open during a model call, a storage call or image work.
"""

import asyncio
import contextlib
import logging
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid5

from langchain_core.runnables import RunnableConfig
from langgraph.graph.state import CompiledStateGraph
from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.copy import CopyRequest, CopyResult, CopyWriter, CopyWriterError
from adaura.adapters.ai.image import (
    TREATMENTS,
    VARIATION,
    ImageModel,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    InputImage,
)
from adaura.adapters.ai_usage import Stopwatch, UsageMeter, UsageRecord, outcome_of, spend_today
from adaura.adapters.assets import record_generated, stored_files
from adaura.adapters.content_state import load_snapshot
from adaura.adapters.credits import find_hold, held_for_job, settle_credits
from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.events import Wakeups
from adaura.adapters.generations import (
    OVERLAY_POLICY,
    OVERLAY_TASK,
    SET_POLICY,
    SET_TASK,
    GenerationSet,
    SetWork,
    close_generation,
    count_attempt,
    delivered_hashes,
    insert_check,
    insert_version,
    load_item,
    load_items,
    load_overlay_job,
    load_set,
    load_version,
    load_work,
    mark_ready,
    mark_undelivered,
    set_for_job,
    show_version,
    version_by_key,
    workflow_run,
)
from adaura.adapters.image_processing import (
    ImageChecker,
    OverlayTooLong,
    Processed,
    ShapingUnavailable,
    Visual,
    draw_overlays,
    fit_to_feed,
    perceptual_hash,
    working_copy,
)
from adaura.adapters.jobs import record_progress
from adaura.adapters.planning import set_run_status
from adaura.adapters.storage import ObjectMissing, ObjectStore, StorageError
from adaura.adapters.tenancy import business_transaction
from adaura.domain.billing.spend_guard import Caps, check
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, should_retry
from adaura.domain.creative.assets import MAX_BYTES, AssetKind, Rendition, object_key
from adaura.domain.creative.format_rules import Copy, Finding, check_copy, check_image
from adaura.domain.creative.generation import (
    COPY_VARIANTS,
    MIN_COPY,
    SLOT_ATTEMPTS,
    Item,
    ItemKind,
    ItemStatus,
    SetStatus,
    copy_charged,
    copy_credit_key,
    copy_key,
    distinct,
    failure_message,
    output_slot,
    overlay_key,
    ready_count,
    seed_of,
    similar_copy,
    visual_key,
)
from adaura.domain.creative.overlays import merge
from adaura.domain.creative.repair import repair_copy
from adaura.workers.runtime import LeaseLost, TaskContext, run_durable
from adaura.workflows.creative import JOINED, Prepared, compile_creative

log = logging.getLogger(__name__)

RETRY_MESSAGE = "The content could not be generated yet. We will try again."
GONE_MESSAGE = "This was removed before it could be generated."
# Above the adapters' own 60 second limit, so their error is the one normally seen.
CALL_TIMEOUT = 75.0
ATTEMPT_TIMEOUT = 600.0
# Codes a second attempt at the same slot cannot change.
_FINAL = frozenset({"model_gone", "generation_unavailable"})
_TRANSIENT = (FailureClass.TRANSIENT, FailureClass.RATE_LIMITED)


def _stop(code: str) -> JobFailure:
    """A failure another attempt cannot fix."""
    return JobFailure(FailureClass.INVALID_INPUT, code, failure_message(code) or code)


def _later(code: str) -> JobFailure:
    return JobFailure(FailureClass.TRANSIENT, code, RETRY_MESSAGE)


def visual_asset_id(job_id: UUID, slot: int, attempt: int) -> UUID:
    """One picture per job, slot and attempt, at paths a rerun writes again."""
    return uuid5(job_id, f"visual:{slot}:{attempt}")


def overlay_asset_id(job_id: UUID) -> UUID:
    return uuid5(job_id, "overlay")


class _Miss(Exception):
    """One counted attempt at a slot produced nothing usable."""

    def __init__(self, code: str, *, blocked: bool = False) -> None:
        super().__init__(code)
        self.code = code
        self.blocked = blocked


@dataclass(frozen=True)
class _Inputs:
    images: tuple[InputImage, ...]
    # The picture the visuals are made from: a result must not be that picture again.
    source_hash: str


@dataclass(frozen=True)
class _Text:
    """A copy variant that passed the Feed rules, and what the check said."""

    copy: Copy
    outcome: str
    findings: tuple[Finding, ...]


def _summary(visuals: int, target: int, texts: int) -> str:
    return f"{visuals} of {target} visuals and {texts} text variants are ready."


class GenerationRuntime:
    """Process-wide dependencies of the generation tasks and the compiled graph."""

    def __init__(self, pool: AsyncConnectionPool, image_model: ImageModel,
                 copy_writer: CopyWriter, storage: ObjectStore, checker: ImageChecker,
                 caps: Caps, meter: UsageMeter, checkpointer: Any,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC),
                 slot_concurrency: int = 2, call_timeout: float = CALL_TIMEOUT,
                 attempt_timeout: float = ATTEMPT_TIMEOUT) -> None:
        self.pool = pool
        self.image_model = image_model
        self.copy_writer = copy_writer
        self.storage = storage
        self.checker = checker
        self.caps = caps
        self.meter = meter
        self.clock = clock
        self.call_timeout = call_timeout
        self.attempt_timeout = attempt_timeout
        self._slots = asyncio.Semaphore(slot_concurrency)
        self._inputs: dict[UUID, _Inputs] = {}
        self._input_locks: dict[UUID, asyncio.Lock] = {}
        # The attempt number of the job each thread is running under, for usage rows.
        self._attempts: dict[UUID, int] = {}
        self.graph: CompiledStateGraph = compile_creative(
            self.prepare, self.visual_slot, self.copy_branch, checkpointer)

    # Graph callbacks ---------------------------------------------------------------------

    async def prepare(self, business_id: UUID, set_id: UUID, job_id: UUID) -> Prepared:
        """Which slots this run works on, or why it may not work at all."""
        async with business_transaction(self.pool, business_id) as conn:
            found = await set_for_job(conn, business_id, job_id, set_id)
            if found is None or found.status is not SetStatus.RUNNING:
                return Prepared(refused="gone")
            items = await load_items(conn, business_id, set_id)
            if not (await current_entitlement(conn)).writable:
                return Prepared(refused="read_only")
            snapshot = await load_snapshot(conn, business_id, found.campaign_id)
            if (snapshot is None or not snapshot.state.editable
                    or snapshot.state.fingerprint != found.input_fingerprint):
                return Prepared(refused="inputs_changed")
        pending = [item for item in items if item.status is ItemStatus.PENDING]
        return Prepared(
            tuple(item.slot for item in pending if item.kind is ItemKind.VISUAL),
            any(item.kind is ItemKind.COPY for item in pending))

    async def _capped(self, conn: AsyncConnection, business_id: UUID) -> str | None:
        """The cap that forbids another model call now, if one does."""
        verdict = check(await spend_today(conn), self.caps, self.clock())
        if verdict.allowed:
            return None
        assert verdict.code is not None
        if verdict.code == "ai_paused":
            log.error("ai_global_cap_reached business=%s operation=creative", business_id)
        return verdict.code

    async def _fail_item(self, conn: AsyncConnection, job_id: UUID, item: Item, code: str,
                         status: ItemStatus = ItemStatus.FAILED) -> None:
        """End a slot without a result and give its hold back."""
        if not await mark_undelivered(conn, item.id, status, code):
            return
        if item.kind is ItemKind.VISUAL:
            hold = await find_hold(conn, visual_key(job_id, item.slot))
            if hold is not None and hold.status == "held":
                await settle_credits(conn, hold.id, 0)
            await record_progress(conn, job_id, "slot_failed", outcome=code,
                                  message=f"Visual {item.slot}: {failure_message(code)}")

    async def visual_slot(self, business_id: UUID, set_id: UUID, job_id: UUID,
                          slot: int) -> None:
        """Deliver one visual slot, or end it with a reason. Raises only for a failure the
        whole job should retry."""
        async with self._slots:
            last: _Miss | None = None
            while True:
                async with business_transaction(self.pool, business_id) as conn:
                    found = await set_for_job(conn, business_id, job_id, set_id)
                    if found is None or found.status is not SetStatus.RUNNING:
                        return
                    item = next((i for i in await load_items(conn, business_id, set_id)
                                 if i.kind is ItemKind.VISUAL and i.slot == slot), None)
                    if item is None or item.status is not ItemStatus.PENDING:
                        return
                    delivered = await version_by_key(conn, business_id,
                                                     visual_key(job_id, slot))
                    if delivered is not None:
                        await self._deliver(conn, job_id, item, delivered.id)
                        return
                    hold = await find_hold(conn, visual_key(job_id, slot))
                    refusal: str | None = None
                    # The request makes the job and its holds in one transaction, so no hold
                    # means the rate is zero. A hold that was released pays for nothing.
                    if hold is not None and hold.status != "held":
                        refusal = "attempts_exhausted"
                    elif last is not None and last.code in _FINAL:
                        refusal = last.code
                    elif item.attempts >= SLOT_ATTEMPTS:
                        refusal = last.code if last else "attempts_exhausted"
                    else:
                        refusal = await self._capped(conn, business_id)
                    if refusal is not None:
                        blocked = last is not None and last.blocked and refusal == last.code
                        await self._fail_item(
                            conn, job_id, item, refusal,
                            ItemStatus.BLOCKED if blocked else ItemStatus.FAILED)
                        return
                    work = await load_work(conn, business_id, found)
                    if work is None:
                        raise _stop("inputs_changed")
                    # Counted before the call: a crash mid-call errs toward fewer calls.
                    attempt = await count_attempt(conn, item.id)
                    if attempt is None:
                        return
                    if attempt == 1:
                        await record_progress(conn, job_id, "slot_started",
                                              message=f"Generating visual {slot}.")
                try:
                    await self._attempt(business_id, job_id, work, item, attempt)
                    return
                except _Miss as miss:
                    last = miss
                except (JobFailure, asyncio.CancelledError) as error:
                    transient = (isinstance(error, asyncio.CancelledError)
                                 or error.failure in _TRANSIENT)
                    if transient:
                        # An outage is not the slot's fault: give the attempt back.
                        with contextlib.suppress(Exception):
                            await asyncio.shield(self._uncount(business_id, item.id))
                    raise

    async def _deliver(self, conn: AsyncConnection, job_id: UUID, item: Item,
                       version_id: UUID) -> None:
        """Show a stored picture in its slot and charge the slot, once."""
        if not await mark_ready(conn, item.id, version_id):
            return
        hold = await find_hold(conn, visual_key(job_id, item.slot))
        if hold is not None and hold.status == "held":
            await settle_credits(conn, hold.id, hold.quoted_credits)
        await record_progress(conn, job_id, "slot_ready", outcome="ready",
                              message=f"Visual {item.slot} is ready.")

    async def _uncount(self, business_id: UUID, item_id: UUID) -> None:
        async with business_transaction(self.pool, business_id) as conn:
            await conn.execute(
                "update adaura.creative_items set attempts = attempts - 1"
                " where id = %s and status = 'pending' and attempts > 0", (item_id,))

    async def _attempt(self, business_id: UUID, job_id: UUID, work: SetWork, item: Item,
                       attempt: int) -> None:
        """One counted model call for a slot, through to the stored version. Raises ``_Miss``
        when the call produced nothing usable."""
        found, slot = work.set, item.slot
        inputs = await self._load_inputs(business_id, job_id, work)
        assert item.treatment is not None
        detail = TREATMENTS[item.treatment.value] + (VARIATION if attempt > 1 else "")
        request = ImageRequest(ImagePurpose.VISUAL, detail, self._image_data(work, item),
                               inputs.images, seed_of(job_id, slot, attempt))
        image, model, prompt_version = await self._call_image(business_id, job_id, slot,
                                                              request)
        accent = work.brand.get("accent_color")
        visual: Visual | None = await self.checker.run(fit_to_feed, image, accent)
        if visual is None:
            raise _Miss("format_blocked", blocked=True)
        async with business_transaction(self.pool, business_id) as conn:
            siblings = await delivered_hashes(conn, business_id, found.id)
        if not distinct(visual.phash, siblings, inputs.source_hash):
            raise _Miss("not_distinct")

        asset_id = visual_asset_id(job_id, slot, attempt)
        stored = visual.image
        clean_key, preview_key = await self._upload(business_id, asset_id, stored)
        repaired = visual.action != "none"
        stale = False
        async with business_transaction(self.pool, business_id) as conn:
            # Under the set's lock: of two slots finishing together with the same picture,
            # the second sees the first and is turned away.
            siblings = await delivered_hashes(conn, business_id, found.id, lock=True)
            current = await set_for_job(conn, business_id, job_id, found.id)
            if (current is None or current.status is not SetStatus.RUNNING
                    or not distinct(visual.phash, siblings, inputs.source_hash)):
                stale = True
            else:
                await record_generated(
                    conn, business_id, asset_id, job_id, content_type=stored.content_type,
                    clean_key=clean_key, preview_key=preview_key, byte_size=len(stored.clean),
                    width=stored.width, height=stored.height, sha256=stored.sha256,
                    output_slot=output_slot(slot, attempt))
                version_id = await insert_version(
                    conn, business_id, item.id,
                    origin="repaired" if repaired else "generated",
                    operation_key=visual_key(job_id, slot), job_id=job_id, model=model,
                    prompt_version=prompt_version, asset_id=asset_id, phash=visual.phash,
                    width=stored.width, height=stored.height, aspect=visual.aspect)
                if version_id is None:
                    existing = await version_by_key(conn, business_id,
                                                    visual_key(job_id, slot))
                    assert existing is not None
                    version_id = existing.id
                else:
                    await insert_check(
                        conn, business_id, version_id, "repaired" if repaired else "passed",
                        check_image(image.width, image.height) if repaired else ())
                await self._deliver(conn, job_id, item, version_id)
        if stale:
            with contextlib.suppress(StorageError):
                await self.storage.delete([clean_key, preview_key])
            raise _Miss("not_distinct")

    def _image_data(self, work: SetWork, item: Item) -> dict[str, str]:
        """What the business wrote, by name. It reaches the model only in data sections."""
        brand, brief = work.brand, work.brief
        values: dict[str, Any] = {
            "product_name": work.product_name,
            "product_description": work.product_description,
            "key_message": brief.key_message,
            "audience": brief.audience,
            "brand_category": brand.get("fashion_category"),
            "brand_voice": brand.get("brand_voice"),
            "brand_colour": brand.get("accent_color"),
            "brand_style": brand.get("visual_treatment"),
        }
        if item.treatment is not None and item.treatment.value == "lifestyle":
            values["scene"] = work.set.scene
        return {name: str(value) for name, value in values.items() if value}

    async def _load_inputs(self, business_id: UUID, job_id: UUID, work: SetWork) -> _Inputs:
        """The reduced input pictures, downloaded once per job attempt and shared by its
        slots."""
        lock = self._input_locks.setdefault(job_id, asyncio.Lock())
        async with lock:
            cached = self._inputs.get(job_id)
            if cached is not None:
                return cached
            images: list[InputImage] = []
            assets = (work.main_asset, *work.reference_assets)
            for index, asset_id in enumerate(assets):
                async with business_transaction(self.pool, business_id) as conn:
                    files = await stored_files(conn, asset_id)
                if files is None or files.removed or files.clean_key is None:
                    raise _stop("inputs_changed")
                try:
                    data = await self.storage.download(files.clean_key, MAX_BYTES)
                except ObjectMissing as error:
                    raise _stop("inputs_changed") from error
                except StorageError as error:
                    raise _later("storage_unavailable") from error
                try:
                    reduced, content_type = await self.checker.run(working_copy, data)
                except OSError as error:  # a stored file that is no longer a picture
                    raise _stop("inputs_changed") from error
                images.append(InputImage("main" if index == 0 else f"reference_{index}",
                                         reduced, content_type))
            source = await self.checker.run(perceptual_hash, images[0].data)
            cached = _Inputs(tuple(images), source)
            self._inputs[job_id] = cached
            return cached

    async def _call_image(self, business_id: UUID, job_id: UUID, slot: int,
                          request: ImageRequest) -> tuple[Processed, str, str]:
        """One model call and one usage row. Returns the first image that passes the same
        check as an upload; the rest are dropped and never stored."""
        watch = Stopwatch()

        async def meter(code: str | None, images: int = 0, tokens: tuple[int, int] = (0, 0),
                        model: str | None = None) -> None:
            await self.meter.record(business_id, UsageRecord(
                job_id=job_id, operation_key=visual_key(job_id, slot), capability="image",
                provider=self.image_model.provider, model=model or self.image_model.model,
                outcome=outcome_of(code), latency_ms=watch.elapsed_ms(),
                input_tokens=tokens[0], output_tokens=tokens[1], image_count=images,
                attempt=self._attempts.get(job_id)))

        try:
            result = await asyncio.wait_for(self.image_model.generate(request),
                                            self.call_timeout)
        except ImageModelError as error:
            if error.code != "generation_unavailable":  # switched off: no call was made
                await meter(error.code, tokens=(error.input_tokens, error.output_tokens))
            if error.failure in _TRANSIENT:
                raise JobFailure(error.failure, error.code, RETRY_MESSAGE) from error
            raise _Miss(error.code) from error
        except TimeoutError as error:
            await meter("model_unavailable")
            raise _later("model_unavailable") from error
        except asyncio.CancelledError:
            raise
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
            raise _Miss(code)
        return chosen, result.model, result.prompt_version

    async def _upload(self, business_id: UUID, asset_id: UUID,
                      image: Processed) -> tuple[str, str]:
        clean_key = object_key(business_id, asset_id, Rendition.CLEAN, image.content_type,
                               AssetKind.GENERATED)
        preview_key = object_key(business_id, asset_id, Rendition.PREVIEW, image.content_type,
                                 AssetKind.GENERATED)
        try:
            await self.storage.upload(clean_key, image.clean, image.content_type.value)
            await self.storage.upload(preview_key, image.preview, "image/jpeg")
        except StorageError as error:
            raise _later("storage_unavailable") from error
        return clean_key, preview_key

    # Copy --------------------------------------------------------------------------------

    async def copy_branch(self, business_id: UUID, set_id: UUID, job_id: UUID) -> None:
        """Write the text variants a set is missing: one call, and one corrected call when
        the first did not give enough that fit the Feed rules."""
        async with business_transaction(self.pool, business_id) as conn:
            found = await set_for_job(conn, business_id, job_id, set_id)
            if found is None or found.status is not SetStatus.RUNNING:
                return
            items = await load_items(conn, business_id, set_id)
            pending = [i for i in items if i.kind is ItemKind.COPY
                       and i.status is ItemStatus.PENDING]
            if not pending:
                return
            capped = await self._capped(conn, business_id)
            if capped is not None:
                for item in pending:
                    await self._fail_item(conn, job_id, item, capped)
                return
            work = await load_work(conn, business_id, found)
            if work is None:
                raise _stop("inputs_changed")
            kept = [await load_version(conn, business_id, i.current_version_id)
                    for i in items if i.kind is ItemKind.COPY and i.status is ItemStatus.READY
                    and i.current_version_id is not None]
        existing = [Copy.from_document(v.copy).text for v in kept if v and v.copy]
        brief = work.brief
        request = CopyRequest(
            language=found.language, tones=found.tones or (brief.tone,),
            objective=work.objective, product_name=work.product_name,
            product_description=work.product_description, audience=brief.audience,
            key_message=brief.key_message, hashtags=brief.hashtags,
            occasion=brief.occasion.name if brief.occasion else None, brand=work.brand,
            references=work.references, variants=COPY_VARIANTS)
        texts, model, prompt_version, reason = await self._write_copy(
            business_id, job_id, request, existing, len(pending))

        async with business_transaction(self.pool, business_id) as conn:
            current = await set_for_job(conn, business_id, job_id, set_id)
            if current is None or current.status is not SetStatus.RUNNING:
                return
            before = ready_count(await load_items(conn, business_id, set_id), ItemKind.COPY)
            stored = 0
            for item, text in zip(pending, texts, strict=False):
                version_id = await insert_version(
                    conn, business_id, item.id,
                    origin="repaired" if text.outcome == "repaired" else "generated",
                    operation_key=copy_key(job_id, item.slot), job_id=job_id, model=model,
                    prompt_version=prompt_version, copy=text.copy.to_document())
                if version_id is None:
                    delivered = await version_by_key(conn, business_id,
                                                     copy_key(job_id, item.slot))
                    assert delivered is not None
                    version_id = delivered.id
                else:
                    await insert_check(conn, business_id, version_id, text.outcome,
                                       text.findings)
                stored += await mark_ready(conn, item.id, version_id)
            for item in pending[len(texts):]:
                await self._fail_item(conn, job_id, item, reason)
            if copy_charged(before, before + stored):
                hold = await find_hold(conn, copy_credit_key(job_id))
                if hold is not None and hold.status == "held":
                    await settle_credits(conn, hold.id, hold.quoted_credits)
            await record_progress(
                conn, job_id, "copy_ready", outcome="ready" if stored else reason,
                message=f"{before + stored} text variants are ready.")

    def _accept(self, result: CopyResult, request: CopyRequest, taken: list[str],
                room: int) -> tuple[list[_Text], str | None]:
        """The variants of one answer that fit the Feed rules after one repair and differ from
        everything already kept. Also the first reason a variant was dropped."""
        accepted: list[_Text] = []
        problem: str | None = None
        chosen = request.tones
        for document in result.variants:
            if len(accepted) >= room:
                break
            tone = str(document.get("tone") or "")
            raw = replace(Copy.from_document(document), language=request.language,
                          tone=tone if tone in chosen else chosen[0])
            before = check_copy(raw, request.objective)
            fixed = repair_copy(raw, request.objective) if before else raw
            after = check_copy(fixed, request.objective)
            if after:
                problem = problem or "; ".join(f"{f.field}: {f.code}" for f in after)
                continue
            if any(similar_copy(fixed.text, other) for other in taken):
                problem = problem or "two variants said the same thing"
                continue
            taken.append(fixed.text)
            accepted.append(_Text(fixed, "repaired" if before else "passed", tuple(before)))
        return accepted, problem

    async def _write_copy(self, business_id: UUID, job_id: UUID, request: CopyRequest,
                          existing: list[str],
                          room: int) -> tuple[list[_Text], str, str, str]:
        """Up to ``room`` usable variants, the model that wrote them, and the reason for the
        ones still missing."""
        taken = list(existing)
        texts: list[_Text] = []
        model, prompt_version = self.copy_writer.model, "copy.v1"
        reason = "copy_invalid"
        feedback: str | None = None
        for _ in range(2):
            try:
                result = await self._call_copy(business_id, job_id,
                                               replace(request, feedback=feedback))
            except CopyWriterError as error:
                if error.failure in _TRANSIENT:
                    raise JobFailure(error.failure, error.code, RETRY_MESSAGE) from error
                reason = error.code
                if error.code in _FINAL:
                    break
                feedback = "The previous answer could not be read. Return valid JSON only."
                continue
            model, prompt_version = result.model, result.prompt_version
            accepted, problem = self._accept(result, request, taken, room - len(texts))
            texts.extend(accepted)
            if len(existing) + len(texts) >= MIN_COPY:
                break
            reason = "copy_invalid"
            feedback = (f"Fix these problems and write different variants: {problem}."
                        if problem else "Too few variants came back. Write different ones.")
        return texts, model, prompt_version, reason

    async def _call_copy(self, business_id: UUID, job_id: UUID,
                         request: CopyRequest) -> CopyResult:
        """One copy call, metered whatever its outcome. A writer that is switched off made no
        call, so it writes no row."""
        watch = Stopwatch()
        result: CopyResult | None = None
        code: str | None = None
        tokens = (0, 0)
        try:
            result = await asyncio.wait_for(self.copy_writer.write(request), self.call_timeout)
            tokens = (result.input_tokens, result.output_tokens)
        except CopyWriterError as error:
            code, tokens = error.code, (error.input_tokens, error.output_tokens)
            raise
        except TimeoutError as error:
            code = "model_unavailable"
            raise CopyWriterError(FailureClass.TRANSIENT, code, RETRY_MESSAGE) from error
        except asyncio.CancelledError:
            code = "generation_unavailable"  # nothing to meter for a call that was cut off
            raise
        except Exception:
            code = "unexpected_error"
            raise
        finally:
            if code != "generation_unavailable":
                await self.meter.record(business_id, UsageRecord(
                    job_id=job_id, operation_key=copy_credit_key(job_id), capability="copy",
                    provider=self.copy_writer.provider,
                    model=result.model if result else self.copy_writer.model,
                    outcome=outcome_of(code), latency_ms=watch.elapsed_ms(),
                    input_tokens=tokens[0], output_tokens=tokens[1],
                    attempt=self._attempts.get(job_id)))
        return result

    # Task body ---------------------------------------------------------------------------

    async def generate_set(self, business_id: UUID, job_id: UUID, set_id: UUID,
                           wakeups: Wakeups | None = None) -> str:
        """Returns the runtime outcome ('succeeded', 'failed', 'retrying', 'duplicate' …)."""

        async def body(ctx: TaskContext) -> None:
            async with ctx.transaction() as conn:
                found = await set_for_job(conn, business_id, job_id, set_id)
                if found is None:
                    await self._release(conn, job_id)
                    await ctx.fail(conn, GONE_MESSAGE, "gone")
                    return
                if found.status is not SetStatus.RUNNING:
                    # Closed by an attempt whose own job write did not land, or by the
                    # reconciler. Nothing more is generated or charged.
                    await self._release(conn, job_id)
                    await ctx.succeed(conn)
                    return
                run = await workflow_run(conn, business_id, set_id)
            config: RunnableConfig = {"configurable": {"thread_id": run.thread_id}}
            self._attempts[job_id] = ctx.claim.attempt
            try:
                refused = await asyncio.wait_for(
                    self._step(config, business_id, set_id, job_id), self.attempt_timeout)
            except LeaseLost:
                raise
            except Exception as error:  # noqa: BLE001 -- classified, retried or recorded below
                failure = self._failure(error, job_id)
                if should_retry(SET_POLICY, failure.failure, ctx.claim.attempt):
                    raise failure from error
                await self._close(ctx, found, run.id, failure.code)
                return
            finally:
                self._attempts.pop(job_id, None)
                self._inputs.pop(job_id, None)
                self._input_locks.pop(job_id, None)
            await self._close(ctx, found, run.id, refused or "attempts_exhausted")

        return await run_durable(self.pool, business_id, job_id, SET_TASK, SET_POLICY, body,
                                 wakeups=wakeups)

    @staticmethod
    def _failure(error: BaseException, job_id: UUID) -> JobFailure:
        if isinstance(error, JobFailure):
            return error
        if isinstance(error, TimeoutError):
            # The time limit for one attempt is handled like an outage.
            return JobFailure(FailureClass.TRANSIENT, "timed_out", RETRY_MESSAGE)
        log.error("generation job %s raised %s", job_id, type(error).__name__, exc_info=error)
        return JobFailure(FailureClass.TRANSIENT, "unexpected_error", RETRY_MESSAGE)

    async def _step(self, config: RunnableConfig, business_id: UUID, set_id: UUID,
                    job_id: UUID) -> str | None:
        """Run or continue the job's thread to its end. Returns ``prepare``'s refusal."""
        snapshot = await self.graph.aget_state(config)
        if snapshot.next:
            # A previous attempt stopped mid-step; only its unfinished branches run again.
            await self.graph.ainvoke(None, config)
        elif snapshot.values.get("outcome") != JOINED:
            await self.graph.ainvoke({"business_id": str(business_id), "set_id": str(set_id),
                                      "job_id": str(job_id)}, config)
        values = (await self.graph.aget_state(config)).values
        return str(values.get("refused") or "") or None

    async def _release(self, conn: AsyncConnection, job_id: UUID) -> None:
        """Give back every hold of the job that is still held. Settling is once-only."""
        for hold in await held_for_job(conn, job_id):
            await settle_credits(conn, hold.id, 0)

    async def _close(self, ctx: TaskContext, found: GenerationSet, run_id: UUID,
                     code: str) -> None:
        """End the set, its unfinished slots, its holds, its campaign's stage and the job in
        one transaction. ``code`` is the reason given to slots that never finished."""
        job_id, business_id = ctx.claim.job_id, ctx.business_id
        async with ctx.transaction() as conn:
            closed = await close_generation(conn, business_id, found.id, job_id, code)
            await set_run_status(conn, run_id, "completed" if closed is None
                                 or closed.status is not SetStatus.FAILED else "failed")
            if closed is None:
                await ctx.succeed(conn)
                return
            message = _summary(closed.visuals, found.target_visuals, closed.texts)
            await record_progress(conn, job_id, "set_done", outcome=closed.status.value,
                                  message=message)
            if closed.status is SetStatus.FAILED:
                reason = closed.failure_code or code
                await ctx.fail(conn, failure_message(reason) or message, reason)
            elif closed.status is SetStatus.STALE:
                await ctx.fail(conn, failure_message("inputs_changed") or message,
                               "inputs_changed")
            else:
                await ctx.succeed(conn, message)
        log.info("generation job %s closed set %s as %s", job_id, found.id,
                 closed.status.value)

    # Overlay -----------------------------------------------------------------------------

    async def render_overlay(self, business_id: UUID, job_id: UUID,
                             wakeups: Wakeups | None = None) -> str:
        async def body(ctx: TaskContext) -> None:
            try:
                await self._overlay(ctx)
            except LeaseLost:
                raise
            except JobFailure as failure:
                if should_retry(OVERLAY_POLICY, failure.failure, ctx.claim.attempt):
                    raise
                async with ctx.transaction() as conn:
                    await ctx.fail(conn, failure.user_message, failure.code)

        return await run_durable(self.pool, business_id, job_id, OVERLAY_TASK, OVERLAY_POLICY,
                                 body, wakeups=wakeups)

    async def _overlay(self, ctx: TaskContext) -> None:
        """Draw the overlays on the picture a model made and store the result as a new
        version of the slot. No model call and no charge."""
        job_id, business_id = ctx.claim.job_id, ctx.business_id
        key = overlay_key(job_id)
        async with ctx.transaction() as conn:
            job = await load_overlay_job(conn, job_id)
            loaded = await load_item(conn, business_id, job.item_id) if job else None
            if job is None or loaded is None:
                await ctx.fail(conn, GONE_MESSAGE, "gone")
                return
            item, set_id = loaded
            if await version_by_key(conn, business_id, key) is not None:
                await ctx.succeed(conn)  # stored by an attempt whose job write did not land
                return
            shown = await load_version(conn, business_id, job.version_id)
            found = await load_set(conn, business_id, set_id)
            if (shown is None or found is None or item.status is not ItemStatus.READY
                    or item.current_version_id != shown.id or shown.asset_id is None
                    or found.status in (SetStatus.RUNNING, SetStatus.STALE)):
                raise _stop("stale_version")
            # Overlays are always drawn on the picture the model made, never on a picture
            # that already carries one: replacing a discount does not leave the old one.
            base = shown
            while base.parent_version_id is not None and base.origin == "overlay":
                parent = await load_version(conn, business_id, base.parent_version_id)
                if parent is None:
                    break
                base = parent
            assert base.asset_id is not None
            files = await stored_files(conn, base.asset_id)
            cursor = await conn.execute(
                "select v.snapshot ->> 'accent_color' from adaura.generation_sets s"
                " join adaura.campaigns c"
                "   on c.business_id = s.business_id and c.id = s.campaign_id"
                " join adaura.brand_versions v"
                "   on v.business_id = c.business_id and v.id = c.brand_version_id"
                " where s.business_id = %s and s.id = %s", (business_id, set_id))
            row = await cursor.fetchone()
            accent = row[0] if row else None
        if files is None or files.removed or files.clean_key is None:
            raise _stop("stale_version")
        overlays = merge(shown.overlays, job.overlay)
        try:
            data = await self.storage.download(files.clean_key, MAX_BYTES)
        except ObjectMissing as error:
            raise _stop("stale_version") from error
        except StorageError as error:
            raise _later("storage_unavailable") from error
        try:
            drawn: Processed = await self.checker.run(draw_overlays, data, overlays, accent)
        except OverlayTooLong as error:
            raise _stop("overlay_too_long") from error
        except ShapingUnavailable as error:
            raise _stop("urdu_not_supported") from error
        visual: Visual | None = await self.checker.run(fit_to_feed, drawn, accent)
        if visual is None or visual.action != "none":
            raise _stop("format_blocked")
        asset_id = overlay_asset_id(job_id)
        clean_key, preview_key = await self._upload(business_id, asset_id, drawn)
        async with ctx.transaction() as conn:
            await record_generated(
                conn, business_id, asset_id, job_id, content_type=drawn.content_type,
                clean_key=clean_key, preview_key=preview_key, byte_size=len(drawn.clean),
                width=drawn.width, height=drawn.height, sha256=drawn.sha256)
            version_id = await insert_version(
                conn, business_id, item.id, origin="overlay", operation_key=key,
                job_id=job_id, model=None, prompt_version=None, asset_id=asset_id,
                phash=visual.phash, width=drawn.width, height=drawn.height,
                aspect=visual.aspect, overlays=overlays, parent_version_id=base.id)
            if version_id is not None:
                await insert_check(conn, business_id, version_id, "passed", ())
                if not await show_version(conn, item.id, version_id, shown.id):
                    # The slot moved on while the picture was drawn: nothing is shown.
                    raise _stop("stale_version")
            await ctx.succeed(conn, "The overlay was added.")


__all__ = ["GenerationRuntime", "overlay_asset_id", "visual_asset_id"]
