"""The calls every creative worker makes: to a model, to storage and to the usage meter.

One copy serves generation sets (``workers/generation.py``) and studio actions on one item
(``workers/studio.py``). A new creative worker uses ``Calls`` instead of writing its own.

What must stay true:

* One usage row for every provider call, whatever its outcome. A provider that is switched
  off made no call, so it writes no row.
* A model that cannot answer is followed by its backups (``backups.py``). Each is a call of its
  own, with its own usage row, and only the last failure reaches the caller.
* No database transaction is open during a model call, a storage call or image work.
* A rate limit, a timeout or an outage is not the content's fault. It raises a transient
  ``JobFailure``: the job is retried with backoff, and the caller gives the counted attempt
  back. Everything else a call can do wrong raises ``Miss``: one counted attempt that produced
  nothing usable.
* A model's answer is raw material. A picture is stored only after the same check an upload
  passes; a text only after the Feed rules and one repair (``accept_copy``).
"""

import asyncio
import contextlib
import logging
from collections.abc import Awaitable, Callable, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Any, Literal, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.copy import CopyRequest, CopyResult, CopyWriter
from adaura.adapters.ai.image import (
    ImageModel,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    InputImage,
    visual_detail,
)
from adaura.adapters.ai.provider_errors import GONE, QUOTA_EXHAUSTED, ModelCallError
from adaura.adapters.ai.reviewer import ContentReviewer, ReviewRequest, ReviewResult
from adaura.adapters.ai_usage import Stopwatch, UsageMeter, UsageRecord, outcome_of, spend_today
from adaura.adapters.assets import StoredFiles, stored_files
from adaura.adapters.generations import SetWork
from adaura.adapters.image_processing import (
    ImageChecker,
    Processed,
    main_colour,
    perceptual_hash,
    working_copy,
)
from adaura.adapters.storage import ObjectMissing, ObjectStore, StorageError
from adaura.adapters.tenancy import business_transaction
from adaura.domain.billing.spend_guard import Caps, check
from adaura.domain.campaigns.jobs import FailureClass, JobFailure
from adaura.domain.creative.assets import MAX_BYTES, AssetKind, Rendition, object_key
from adaura.domain.creative.format_rules import Copy, Finding, check_copy
from adaura.domain.creative.generation import Item, failure_message, similar_copy
from adaura.domain.creative.repair import repair_copy
from adaura.workers.backups import CALL_TIMEOUT, Lineup, Named, ask, under_caps

log = logging.getLogger(__name__)

RETRY_MESSAGE = "The content could not be generated yet. We will try again."
TRANSIENT = (FailureClass.TRANSIENT, FailureClass.RATE_LIMITED)
# Codes a second attempt at the same thing cannot change today.
FINAL = frozenset({GONE, QUOTA_EXHAUSTED, "generation_unavailable"})
UNREADABLE_FEEDBACK = "The previous answer could not be read. Return valid JSON only."


class Miss(Exception):
    """One counted attempt produced nothing usable. ``blocked`` marks a result the format
    rules turned away, as opposed to one the model did not give. ``detail`` is what to tell
    the model on the corrected call; it is never shown to a member."""

    def __init__(self, code: str, *, blocked: bool = False, detail: str | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.blocked = blocked
        self.detail = detail


def stop(code: str) -> JobFailure:
    """A failure another attempt cannot fix."""
    return JobFailure(FailureClass.INVALID_INPUT, code, failure_message(code) or code)


def later(code: str) -> JobFailure:
    return JobFailure(FailureClass.TRANSIENT, code, RETRY_MESSAGE)


@dataclass(frozen=True)
class Tag:
    """Whose call it is, for the usage row."""

    business_id: UUID
    job_id: UUID
    operation_key: str
    attempt: int | None = None


@dataclass(frozen=True)
class Inputs:
    images: tuple[InputImage, ...]
    # The picture the visuals are made from: a result must not be that picture again.
    source_hash: str


@dataclass(frozen=True)
class Text:
    """A copy variant that passed the Feed rules, and what the check said."""

    copy: Copy
    outcome: str
    findings: tuple[Finding, ...]


class _Counted(Protocol):
    """What every text model's result says about the call that made it."""

    @property
    def model(self) -> str: ...
    @property
    def input_tokens(self) -> int: ...
    @property
    def output_tokens(self) -> int: ...


class Calls:
    """Process-wide dependencies of the creative workers, and the calls made with them."""

    def __init__(self, pool: AsyncConnectionPool, storage: ObjectStore, checker: ImageChecker,
                 caps: Caps, meter: UsageMeter,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC),
                 call_timeout: float = CALL_TIMEOUT) -> None:
        self.pool = pool
        self.storage = storage
        self.checker = checker
        self.caps = caps
        self.meter = meter
        self.clock = clock
        self.call_timeout = call_timeout

    def transaction(self, business_id: UUID) -> AbstractAsyncContextManager[AsyncConnection]:
        """A short worker transaction for the business, with no acting user."""
        return business_transaction(self.pool, business_id)

    async def capped(self, conn: AsyncConnection, business_id: UUID) -> str | None:
        """The daily cap that forbids another model call now, if one does."""
        verdict = check(await spend_today(conn), self.caps, self.clock())
        if verdict.allowed:
            return None
        assert verdict.code is not None
        if verdict.code == "ai_paused":
            log.error("ai_global_cap_reached business=%s operation=creative", business_id)
        return verdict.code

    # Storage -----------------------------------------------------------------------------

    async def fetch(self, business_id: UUID, asset_id: UUID,
                    gone: str = "inputs_changed") -> tuple[bytes, StoredFiles]:
        """The stored clean file of an asset. ``gone`` is the reason given when the asset or
        its file no longer exists."""
        async with self.transaction(business_id) as conn:
            files = await stored_files(conn, asset_id)
        if files is None or files.removed or files.clean_key is None:
            raise stop(gone)
        return await self.download(files.clean_key, gone), files

    async def download(self, key: str, gone: str = "inputs_changed") -> bytes:
        try:
            return await self.storage.download(key, MAX_BYTES)
        except ObjectMissing as error:
            raise stop(gone) from error
        except StorageError as error:
            raise later("storage_unavailable") from error

    async def reduced(self, business_id: UUID, asset_id: UUID, label: str, *,
                      product: bool = False) -> InputImage:
        """An asset as a model sees it: a reduced copy, because a full-size file costs tokens
        and memory. ``product`` marks a photo whose main colour the result must keep."""
        data, _ = await self.fetch(business_id, asset_id)
        try:
            small, content_type = await self.checker.run(working_copy, data)
        except OSError as error:  # a stored file that is no longer a picture
            raise stop("inputs_changed") from error
        colour = await self.checker.run(main_colour, small) if product else None
        return InputImage(label, small, content_type, colour)

    async def inputs(self, business_id: UUID, work: SetWork) -> Inputs:
        """The pictures a visual is made from: the main one first, then the references."""
        images = [
            await self.reduced(business_id, asset_id, "main" if index == 0
                               else f"reference_{index}",
                               product=asset_id == work.product_asset)
            for index, asset_id in enumerate((work.main_asset, *work.reference_assets))]
        return Inputs(tuple(images), await self.checker.run(perceptual_hash, images[0].data))

    async def upload(self, business_id: UUID, asset_id: UUID,
                     image: Processed) -> tuple[str, str]:
        """Store a checked picture and its preview. Returns the two keys."""
        clean_key = object_key(business_id, asset_id, Rendition.CLEAN, image.content_type,
                               AssetKind.GENERATED)
        preview_key = object_key(business_id, asset_id, Rendition.PREVIEW, image.content_type,
                                 AssetKind.GENERATED)
        try:
            await self.storage.upload(clean_key, image.clean, image.content_type.value)
            await self.storage.upload(preview_key, image.preview, "image/jpeg")
        except StorageError as error:
            raise later("storage_unavailable") from error
        return clean_key, preview_key

    async def discard(self, keys: Sequence[str]) -> None:
        """Remove files whose version was not stored after all. Best effort: a leftover file
        is unreachable, because nothing points at it."""
        with contextlib.suppress(StorageError):
            await self.storage.delete(list(keys))

    # Models ------------------------------------------------------------------------------

    async def _meter(self, tag: Tag, capability: Literal["image", "edit", "copy", "review"],
                     provider: str, model: str,
                     watch: Stopwatch, code: str | None, tokens: tuple[int, int] = (0, 0),
                     images: int = 0) -> None:
        await self.meter.record(tag.business_id, UsageRecord(
            job_id=tag.job_id, operation_key=tag.operation_key, capability=capability,
            provider=provider, model=model, outcome=outcome_of(code),
            latency_ms=watch.elapsed_ms(), input_tokens=tokens[0], output_tokens=tokens[1],
            image_count=images, attempt=tag.attempt))

    async def _ask[M: Named, R](self, models: Lineup[M], call: Callable[[M], Awaitable[R]],
                                tag: Tag, only: str | None = None) -> R:
        return await ask(models, call,
                         under_caps(self.pool, tag.business_id, self.caps, self.clock), only)

    async def image(self, models: Lineup[ImageModel], request: ImageRequest,
                    tag: Tag) -> tuple[Processed, str, str]:
        """One picture, with the model and prompt version that made it."""
        return await self._ask(models, lambda model: self._image(model, request, tag), tag)

    async def _image(self, model: ImageModel, request: ImageRequest,
                     tag: Tag) -> tuple[Processed, str, str]:
        """One image call and one usage row. Returns the first image that passes the same
        check as an upload; the other images are dropped and never stored."""
        watch = Stopwatch()
        capability: Literal["image", "edit"] = (
            "edit" if request.purpose is ImagePurpose.EDIT else "image")

        async def meter(code: str | None, images: int = 0, tokens: tuple[int, int] = (0, 0),
                        name: str | None = None) -> None:
            await self._meter(tag, capability, model.provider, name or model.model, watch,
                              code, tokens, images)

        try:
            result = await asyncio.wait_for(model.generate(request), self.call_timeout)
        except ImageModelError as error:
            if error.code != "generation_unavailable":  # switched off: no call was made
                await meter(error.code, tokens=(error.input_tokens, error.output_tokens))
            if error.passing:
                raise JobFailure(error.failure, error.code, RETRY_MESSAGE) from error
            raise Miss(error.code) from error
        except TimeoutError as error:
            await meter("model_unavailable")
            raise later("model_unavailable") from error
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
                        tokens=(result.input_tokens, result.output_tokens), name=result.model)
        if chosen is None:
            assert code is not None
            raise Miss(code)
        return chosen, result.model, result.prompt_version

    async def _text[R: _Counted](self, tag: Tag, capability: Literal["copy", "review"],
                                 provider: str, model: str, call: Awaitable[R]) -> R:
        """One call to a text model and one usage row, whatever its outcome. A provider that
        is switched off made no call and writes no row. The provider's daily quota is not
        the job's to retry: it raises ``Miss`` with ``model_quota_exhausted`` and the caller
        waits for the reset."""
        watch = Stopwatch()
        result: R | None = None
        code: str | None = None
        tokens = (0, 0)
        try:
            result = await asyncio.wait_for(call, self.call_timeout)
            tokens = (result.input_tokens, result.output_tokens)
        except ModelCallError as error:
            code, tokens = error.code, (error.input_tokens, error.output_tokens)
            if error.passing:
                raise JobFailure(error.failure, error.code, RETRY_MESSAGE) from error
            raise Miss(error.code) from error
        except TimeoutError as error:
            code = "model_unavailable"
            raise later(code) from error
        except asyncio.CancelledError:
            code = "generation_unavailable"  # nothing to meter for a call that was cut off
            raise
        except Exception:
            code = "unexpected_error"
            raise
        finally:
            if code != "generation_unavailable":
                await self._meter(tag, capability, provider,
                                  result.model if result else model, watch, code, tokens)
        return result

    async def copy(self, writers: Lineup[CopyWriter], request: CopyRequest,
                   tag: Tag) -> CopyResult:
        """One answer of a copy writer; every call is metered whatever its outcome."""
        return await self._ask(writers, lambda writer: self._text(
            tag, "copy", writer.provider, writer.model, writer.write(request)), tag)

    async def review(self, reviewers: Lineup[ContentReviewer], request: ReviewRequest,
                     tag: Tag, only: str | None = None) -> ReviewResult:
        """One answer of a reviewer, of the model named ``only`` when it is there; every call
        is metered whatever its outcome. The answer is raw material: the review rules decide
        whether it is usable (``domain/creative/review.py``)."""
        return await self._ask(reviewers, lambda reviewer: self._text(
            tag, "review", reviewer.provider, reviewer.model, reviewer.review(request)),
            tag, only)


# Requests -----------------------------------------------------------------------------------


def _own_scene(work: SetWork, item: Item) -> str | None:
    """The member's scene, which is for the lifestyle pictures only."""
    lifestyle = item.treatment is not None and item.treatment.value == "lifestyle"
    return work.set.scene if lifestyle else None


def image_data(work: SetWork, item: Item) -> dict[str, str]:
    """What the business wrote that can be seen in a picture, by name. It reaches the model only
    in data sections. The key message is left out, because an image model draws words it reads,
    and so is the brand's preferred style: it already chose the treatments of the set."""
    brand, brief = work.brand, work.brief
    values: dict[str, Any] = {
        "product_name": work.product_name,
        "product_description": work.product_description,
        "audience": brief.audience,
        # What a setting and its decoration must belong to.
        "place": brand.get("primary_market"),
        "occasion": brief.occasion.name if brief.occasion else None,
        "brand_category": brand.get("fashion_category"),
        "brand_voice": brand.get("brand_voice"),
        "brand_colour": brand.get("accent_color"),
        "scene": _own_scene(work, item),
    }
    return {name: str(value) for name, value in values.items() if value}


def visual_request(work: SetWork, item: Item, images: tuple[InputImage, ...], seed: int,
                   *, varied: bool) -> ImageRequest:
    """A new picture for a slot. ``varied`` asks for a different take: the second attempt at
    a slot, so the retry is not the same request again."""
    assert item.treatment is not None
    occasion = work.brief.occasion
    detail = visual_detail(item.treatment.value, on_model=work.on_model,
                           occasion=occasion.name if occasion else None,
                           own_scene=bool(_own_scene(work, item)), varied=varied)
    return ImageRequest(ImagePurpose.VISUAL, detail, image_data(work, item), images, seed)


def copy_request(work: SetWork, tones: tuple[str, ...], variants: int) -> CopyRequest:
    """The text request for a set's campaign. A rewrite adds its own fields with
    ``dataclasses.replace``."""
    brief = work.brief
    return CopyRequest(
        language=work.set.language, tones=tones or (brief.tone,), objective=work.objective,
        product_name=work.product_name, product_description=work.product_description,
        audience=brief.audience, key_message=brief.key_message, hashtags=brief.hashtags,
        occasion=brief.occasion.name if brief.occasion else None, brand=work.brand,
        references=work.references, variants=variants)


def accept_copy(result: CopyResult, request: CopyRequest, taken: list[str],
                room: int) -> tuple[list[Text], str | None]:
    """The variants of one answer that fit the Feed rules after one repair and differ from
    everything in ``taken``, which grows with each one accepted. Also the first reason a
    variant was dropped, as feedback for a corrected call."""
    accepted: list[Text] = []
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
        accepted.append(Text(fixed, "repaired" if before else "passed", tuple(before)))
    return accepted, problem
