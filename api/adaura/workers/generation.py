"""Generate a set of visuals and copy (FR-041, FR-043 to FR-061; D34, D36).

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

No transaction is open during a model call, a storage call or image work. The calls
themselves (model, storage, usage meter) are ``workers/creative_calls.py``, shared with the
studio worker.
"""

import asyncio
import contextlib
import logging
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid5

from langchain_core.runnables import RunnableConfig
from langgraph.graph.state import CompiledStateGraph
from psycopg import AsyncConnection

from adaura.adapters.ai.copy import CopyRequest, CopyWriter
from adaura.adapters.ai.image import ImageModel
from adaura.adapters.assets import record_generated
from adaura.adapters.content_state import load_snapshot
from adaura.adapters.credits import find_hold, held_for_job, settle_credits
from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.events import Wakeups
from adaura.adapters.generations import (
    SET_POLICY,
    SET_TASK,
    GenerationSet,
    SetWork,
    close_generation,
    count_attempt,
    delivered_hashes,
    insert_check,
    insert_version,
    load_items,
    load_version,
    load_work,
    mark_ready,
    mark_undelivered,
    set_for_job,
    version_by_key,
    workflow_run,
)
from adaura.adapters.image_processing import Visual, fit_to_feed
from adaura.adapters.jobs import record_progress
from adaura.adapters.planning import set_run_status
from adaura.adapters.reviews import queue_missing_reviews
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, should_retry
from adaura.domain.creative.format_rules import Copy, check_image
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
    ready_count,
    seed_of,
    visual_key,
)
from adaura.workers.backups import Lineup
from adaura.workers.creative_calls import (
    FINAL,
    RETRY_MESSAGE,
    TRANSIENT,
    UNREADABLE_FEEDBACK,
    Calls,
    Inputs,
    Miss,
    Tag,
    Text,
    accept_copy,
    copy_request,
    stop,
    visual_request,
)
from adaura.workers.runtime import LeaseLost, TaskContext, run_durable
from adaura.workflows.creative import JOINED, Prepared, compile_creative

log = logging.getLogger(__name__)

GONE_MESSAGE = "This was removed before it could be generated."
ATTEMPT_TIMEOUT = 600.0
def visual_asset_id(job_id: UUID, slot: int, attempt: int) -> UUID:
    """One picture per job, slot and attempt, at paths a rerun writes again."""
    return uuid5(job_id, f"visual:{slot}:{attempt}")


def _summary(visuals: int, target: int, texts: int) -> str:
    return f"{visuals} of {target} visuals and {texts} text variants are ready."


class GenerationRuntime:
    """Process-wide dependencies of the generation tasks and the compiled graph."""

    def __init__(self, calls: Calls, image_models: Lineup[ImageModel],
                 copy_writers: Lineup[CopyWriter], checkpointer: Any, slot_concurrency: int = 2,
                 attempt_timeout: float = ATTEMPT_TIMEOUT) -> None:
        self.calls = calls
        self.image_models = image_models
        self.copy_writers = copy_writers
        self.attempt_timeout = attempt_timeout
        self._slots = asyncio.Semaphore(slot_concurrency)
        self._inputs: dict[UUID, Inputs] = {}
        self._input_locks: dict[UUID, asyncio.Lock] = {}
        # The attempt number of the job each thread is running under, for usage rows.
        self._attempts: dict[UUID, int] = {}
        self.graph: CompiledStateGraph = compile_creative(
            self.prepare, self.visual_slot, self.copy_branch, checkpointer)

    # Graph callbacks ---------------------------------------------------------------------

    async def prepare(self, business_id: UUID, set_id: UUID, job_id: UUID) -> Prepared:
        """Which slots this run works on, or why it may not work at all."""
        async with self.calls.transaction(business_id) as conn:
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
            last: Miss | None = None
            while True:
                async with self.calls.transaction(business_id) as conn:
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
                    elif last is not None and last.code in FINAL:
                        refusal = last.code
                    elif item.attempts >= SLOT_ATTEMPTS:
                        refusal = last.code if last else "attempts_exhausted"
                    else:
                        refusal = await self.calls.capped(conn, business_id)
                    if refusal is not None:
                        blocked = last is not None and last.blocked and refusal == last.code
                        await self._fail_item(
                            conn, job_id, item, refusal,
                            ItemStatus.BLOCKED if blocked else ItemStatus.FAILED)
                        return
                    work = await load_work(conn, business_id, found)
                    if work is None:
                        raise stop("inputs_changed")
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
                except Miss as miss:
                    last = miss
                except (JobFailure, asyncio.CancelledError) as error:
                    transient = (isinstance(error, asyncio.CancelledError)
                                 or error.failure in TRANSIENT)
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
        async with self.calls.transaction(business_id) as conn:
            await conn.execute(
                "update adaura.creative_items set attempts = attempts - 1"
                " where id = %s and status = 'pending' and attempts > 0", (item_id,))

    async def _attempt(self, business_id: UUID, job_id: UUID, work: SetWork, item: Item,
                       attempt: int) -> None:
        """One counted model call for a slot, through to the stored version. Raises ``Miss``
        when the call produced nothing usable."""
        found, slot = work.set, item.slot
        inputs = await self._load_inputs(business_id, job_id, work)
        # The second attempt asks for a different take, so it is not the same request again.
        request = visual_request(work, item, inputs.images, seed_of(job_id, slot, attempt),
                                 varied=attempt > 1)
        image, model, prompt_version = await self.calls.image(
            self.image_models, request,
            Tag(business_id, job_id, visual_key(job_id, slot), self._attempts.get(job_id)))
        accent = work.brand.get("accent_color")
        visual: Visual | None = await self.calls.checker.run(fit_to_feed, image, accent)
        if visual is None:
            raise Miss("format_blocked", blocked=True)
        async with self.calls.transaction(business_id) as conn:
            siblings = await delivered_hashes(conn, business_id, found.id)
        if not distinct(visual.phash, siblings, inputs.source_hash):
            raise Miss("not_distinct")

        asset_id = visual_asset_id(job_id, slot, attempt)
        stored = visual.image
        clean_key, preview_key = await self.calls.upload(business_id, asset_id, stored)
        repaired = visual.action != "none"
        stale = False
        async with self.calls.transaction(business_id) as conn:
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
            await self.calls.discard((clean_key, preview_key))
            raise Miss("not_distinct")

    async def _load_inputs(self, business_id: UUID, job_id: UUID, work: SetWork) -> Inputs:
        """The reduced input pictures, downloaded once per job attempt and shared by its
        slots."""
        lock = self._input_locks.setdefault(job_id, asyncio.Lock())
        async with lock:
            cached = self._inputs.get(job_id)
            if cached is None:
                cached = self._inputs[job_id] = await self.calls.inputs(business_id, work)
            return cached

    # Copy --------------------------------------------------------------------------------

    async def copy_branch(self, business_id: UUID, set_id: UUID, job_id: UUID) -> None:
        """Write the text variants a set is missing: one call, and one corrected call when
        the first did not give enough that fit the Feed rules."""
        async with self.calls.transaction(business_id) as conn:
            found = await set_for_job(conn, business_id, job_id, set_id)
            if found is None or found.status is not SetStatus.RUNNING:
                return
            items = await load_items(conn, business_id, set_id)
            pending = [i for i in items if i.kind is ItemKind.COPY
                       and i.status is ItemStatus.PENDING]
            if not pending:
                return
            capped = await self.calls.capped(conn, business_id)
            if capped is not None:
                for item in pending:
                    await self._fail_item(conn, job_id, item, capped)
                return
            work = await load_work(conn, business_id, found)
            if work is None:
                raise stop("inputs_changed")
            kept = [await load_version(conn, business_id, i.current_version_id)
                    for i in items if i.kind is ItemKind.COPY and i.status is ItemStatus.READY
                    and i.current_version_id is not None]
        existing = [Copy.from_document(v.copy).text for v in kept if v and v.copy]
        texts, model, prompt_version, reason = await self._write_copy(
            business_id, job_id, copy_request(work, found.tones, COPY_VARIANTS), existing,
            len(pending))

        async with self.calls.transaction(business_id) as conn:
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

    async def _write_copy(self, business_id: UUID, job_id: UUID, request: CopyRequest,
                          existing: list[str],
                          room: int) -> tuple[list[Text], str, str, str]:
        """Up to ``room`` usable variants, the model that wrote them, and the reason for the
        ones still missing."""
        taken = list(existing)
        texts: list[Text] = []
        model, prompt_version = self.copy_writers.first.model, request.prompt_version
        reason = "copy_invalid"
        feedback: str | None = None
        tag = Tag(business_id, job_id, copy_credit_key(job_id), self._attempts.get(job_id))
        for _ in range(2):
            try:
                result = await self.calls.copy(self.copy_writers,
                                               replace(request, feedback=feedback), tag)
            except Miss as miss:
                reason = miss.code
                if miss.code in FINAL:
                    break
                feedback = UNREADABLE_FEEDBACK
                continue
            model, prompt_version = result.model, result.prompt_version
            accepted, problem = accept_copy(result, request, taken, room - len(texts))
            texts.extend(accepted)
            if len(existing) + len(texts) >= MIN_COPY:
                break
            reason = "copy_invalid"
            feedback = (f"Fix these problems and write different variants: {problem}."
                        if problem else "Too few variants came back. Write different ones.")
        return texts, model, prompt_version, reason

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

        return await run_durable(self.calls.pool, business_id, job_id, SET_TASK, SET_POLICY,
                                 body, wakeups=wakeups)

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
            if closed.status in (SetStatus.COMPLETE, SetStatus.PARTIAL):
                # Every delivered version is reviewed without anyone asking (FR-069). A set
                # with no text yet has nothing queued: nobody can approve it as it is.
                await queue_missing_reviews(conn, business_id, found.campaign_id,
                                            set_id=found.id)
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

__all__ = ["GenerationRuntime", "visual_asset_id"]
