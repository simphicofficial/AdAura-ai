"""The makers of a studio action (D43): what each kind of work produces.

A maker turns one item operation into a picture or a text that is checked and ready to
store. It runs with no transaction open and writes nothing to the database.
``workers/studio.py`` owns everything around it: the rechecks, the counted calls, storing,
charging and ending.

Each kind of work has exactly one maker (``_MAKERS``). A new kind of work adds one method
and one row there; the run loop does not change.

What must stay true:

* A maker raises ``Miss`` for a result that used a model call and cannot be shown (the run
  loop may ask again), and ``stop`` for a reason no second call can repair.
* Crop and overlay are drawn again from the source picture with the crop and overlays the
  item shows now, so drawing twice never stacks.
* A paid picture is clean: it does not carry the crop or overlays of the one it replaces.
* A restored picture is a copy of the old file, checked against its recorded sha256.
"""

import hashlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from uuid import UUID

from adaura.adapters.ai.copy import CopyWriter
from adaura.adapters.ai.image import (
    ASPECT_RATIO,
    EDIT_REQUEST,
    ImageModel,
    ImagePurpose,
    ImageRequest,
    InputImage,
)
from adaura.adapters.generations import (
    SetWork,
    Version,
)
from adaura.adapters.image_processing import (
    OverlayTooLong,
    Processed,
    ShapingUnavailable,
    Visual,
    difference,
    fit_to_feed,
    render,
    working_copy,
)
from adaura.adapters.studio import (
    ItemJob,
)
from adaura.domain.creative.format_rules import Copy, Finding, check_copy, check_image
from adaura.domain.creative.generation import (
    GenerationRefused,
    distinct,
    seed_of,
)
from adaura.domain.creative.overlays import Overlay, merge
from adaura.domain.creative.studio import (
    Crop,
    Work,
    changed,
    crop_box,
    is_derivative,
    operation_key,
    source_of,
)
from adaura.workers.backups import Lineup
from adaura.workers.creative_calls import (
    UNREADABLE_FEEDBACK,
    Calls,
    Miss,
    Tag,
    accept_copy,
    copy_request,
    stop,
    visual_request,
)

# Added to an edit's second call, when the first changed nothing a viewer could see.
EMPHASIS = " Make the change clearly visible."


@dataclass(frozen=True)
class Facts:
    """What a maker needs from the database, read in the transaction that rechecks."""

    work: SetWork | None = None
    accent: str | None = None
    # Pictures a result must differ from, and texts it must not repeat.
    hashes: tuple[str, ...] = ()
    texts: tuple[str, ...] = ()


@dataclass(frozen=True)
class Made:
    """What a maker produced: a picture or a text, checked and ready to store."""

    parent_version_id: UUID
    image: Processed | None = None
    phash: str | None = None
    aspect: str | None = None
    copy: Copy | None = None
    overlays: tuple[Overlay, ...] = ()
    crop: Crop | None = None
    model: str | None = None
    prompt_version: str | None = None
    outcome: str = "passed"
    findings: tuple[Finding, ...] = ()
    # The input picture a new visual must not be a copy of.
    source_hash: str | None = None


Maker = Callable[["Makers", ItemJob, Facts, int, Miss | None], Awaitable[Made]]


class Makers:
    """The models a maker may call. ``edit_models`` may be different models from the ones
    that make new pictures (``ADAURA_AI_EDIT``)."""

    def __init__(self, calls: Calls, image_models: Lineup[ImageModel],
                 edit_models: Lineup[ImageModel], copy_writers: Lineup[CopyWriter]) -> None:
        self.calls = calls
        self.image_models = image_models
        self.edit_models = edit_models
        self.copy_writers = copy_writers

    async def make(self, job: ItemJob, facts: Facts, attempt: int,
                   last: Miss | None) -> Made:
        """Run the one maker of this job's work. ``last`` is what was wrong with the
        previous counted call, so the next one can be told."""
        return await _MAKERS[job.work](self, job, facts, attempt, last)

    def _tag(self, job: ItemJob, attempt: int) -> Tag:
        operation = job.operation
        return Tag(operation.business_id, operation.job_id, operation_key(operation.job_id),
                   attempt)

    async def _picture(self, job: ItemJob, facts: Facts, image: Processed, model: str,
                       prompt_version: str, source_hash: str | None = None) -> Made:
        """A model's picture brought to a Feed size and compared with the others."""
        visual: Visual | None = await self.calls.checker.run(fit_to_feed, image, facts.accent)
        if visual is None:
            raise Miss("format_blocked", blocked=True)
        if not distinct(visual.phash, facts.hashes, source_hash):
            raise Miss("not_distinct")
        repaired = visual.action != "none"
        return Made(
            parent_version_id=job.shown.id, image=visual.image, phash=visual.phash,
            aspect=visual.aspect, model=model, prompt_version=prompt_version,
            outcome="repaired" if repaired else "passed",
            findings=tuple(check_image(image.width, image.height)) if repaired else (),
            source_hash=source_hash)

    async def _new_visual(self, job: ItemJob, facts: Facts, attempt: int,
                          last: Miss | None) -> Made:
        assert facts.work is not None and job.item is not None
        operation = job.operation
        inputs = await self.calls.inputs(operation.business_id, facts.work)
        # Always asked as a different take: the member already has the usual one.
        request = visual_request(facts.work, job.item, inputs.images,
                                 seed_of(operation.job_id, job.item.slot, attempt), varied=True)
        image, model, prompt_version = await self.calls.image(
            self.image_models, request, self._tag(job, attempt))
        return await self._picture(job, facts, image, model, prompt_version, inputs.source_hash)

    async def _edit_visual(self, job: ItemJob, facts: Facts, attempt: int,
                           last: Miss | None) -> Made:
        assert job.item is not None
        operation = job.operation
        source = source_of(job.shown, job.versions)
        data = await self._clean_file(job, source)
        small, content_type = await self.calls.checker.run(working_copy, data)
        # A member's instruction, or a reviewer's suggestion the member accepted.
        wanted = str(operation.params.get("instruction") or operation.params.get("text") or "")
        request = ImageRequest(
            ImagePurpose.EDIT, EMPHASIS if attempt > 1 else "", {EDIT_REQUEST: wanted},
            (InputImage("photograph", small, content_type),),
            seed_of(operation.job_id, job.item.slot, attempt),
            aspect_ratio=source.aspect or ASPECT_RATIO)
        image, model, prompt_version = await self.calls.image(
            self.edit_models, request, self._tag(job, attempt))
        made = await self._picture(job, facts, image, model, prompt_version)
        assert made.image is not None
        if not changed(await self.calls.checker.run(difference, data, made.image.clean)):
            raise Miss("not_changed")
        return made

    async def _write_copy(self, job: ItemJob, facts: Facts, attempt: int,
                          last: Miss | None) -> Made:
        assert facts.work is not None
        params = job.operation.params
        current = Copy.from_document(job.shown.copy or {})
        tone = str(params.get("tone") or current.tone)
        request = replace(
            copy_request(facts.work, (tone,) if tone else (), 1),
            revise=current.to_document(), siblings=facts.texts,
            guidance=str(params["text"]) if params.get("text") else None,
            feedback=(last.detail or UNREADABLE_FEEDBACK) if last else None)
        result = await self.calls.copy(self.copy_writers, request, self._tag(job, attempt))
        accepted, problem = accept_copy(result, request, [*facts.texts, current.text], 1)
        if not accepted:
            raise Miss("copy_invalid", detail=(
                f"Fix these problems and write a different text: {problem}." if problem
                else "No text came back. Write one."))
        text = accepted[0]
        return Made(parent_version_id=job.shown.id, copy=text.copy, model=result.model,
                    prompt_version=result.prompt_version, outcome=text.outcome,
                    findings=text.findings)

    async def _redraw(self, job: ItemJob, facts: Facts, attempt: int,
                      last: Miss | None) -> Made:
        """A crop or an overlay: the source picture drawn again with the crop and overlays
        the item shows now, one of them changed."""
        shown, params = job.shown, job.operation.params
        source = source_of(shown, job.versions)
        overlays = tuple(shown.overlays)
        if "overlay" in params:
            wanted = params["overlay"]
            overlays = merge(overlays, Overlay.from_payload(dict(wanted))) if wanted else ()
        crop = shown.crop
        if "crop" in params:
            crop = Crop.from_payload(params["crop"]) if params["crop"] else None
        data = await self._clean_file(job, source)
        try:
            box = crop_box(source.width or 0, source.height or 0, crop)
            drawn: Processed = await self.calls.checker.run(render, data, box, overlays,
                                                            facts.accent)
        except OverlayTooLong as error:
            raise stop("overlay_too_long") from error
        except ShapingUnavailable as error:
            raise stop("urdu_not_supported") from error
        except (GenerationRefused, ValueError) as error:
            raise stop("format_blocked") from error
        visual: Visual | None = await self.calls.checker.run(fit_to_feed, drawn, facts.accent)
        if visual is None or visual.action != "none":
            raise stop("format_blocked")
        return Made(parent_version_id=source.id, image=drawn, phash=visual.phash,
                    aspect=visual.aspect, overlays=overlays, crop=crop)

    async def _restore(self, job: ItemJob, facts: Facts, attempt: int,
                       last: Miss | None) -> Made:
        """An earlier version brought back exactly: a text as it was, a picture as a copy of
        its file. The copy is checked against the recorded sha256, so a file that changed
        or went missing is never shown as the old version."""
        try:
            target = job.versions.get(UUID(str(job.operation.params.get("version_id"))))
        except ValueError:
            target = None
        if target is None:
            raise stop("version_unavailable")
        if target.copy is not None:
            return self._text(job, Copy.from_document(target.copy), target.id)
        assert target.asset_id is not None
        data, files = await self.calls.fetch(job.operation.business_id, target.asset_id,
                                             "version_unavailable")
        digest = hashlib.sha256(data).hexdigest()
        if (files.sha256 != digest or files.preview_key is None or files.content_type is None
                or target.width is None or target.height is None):
            raise stop("version_unavailable")
        preview = await self.calls.download(files.preview_key, "version_unavailable")
        # A derivative keeps pointing at its source, so a later crop or overlay is still
        # drawn from the clean picture.
        parent = source_of(target, job.versions).id if is_derivative(target) else target.id
        return Made(
            parent_version_id=parent,
            image=Processed(files.content_type, data, preview, target.width, target.height,
                            digest, digest),
            phash=target.phash, aspect=target.aspect, overlays=target.overlays,
            crop=target.crop)

    async def _edit_copy(self, job: ItemJob, facts: Facts, attempt: int,
                         last: Miss | None) -> Made:
        return self._text(job, Copy.from_document(dict(job.operation.params.get("copy") or {})),
                          job.shown.id)

    def _text(self, job: ItemJob, copy: Copy, parent: UUID) -> Made:
        """A text that no model wrote now: a manual edit or a restored version. The API
        checked a manual edit already; the worker checks again, because it is the one writer
        of versions and the rules may have changed since an old version was stored."""
        if check_copy(copy, job.objective):
            raise stop("format_blocked")
        return Made(parent_version_id=parent, copy=copy)

    async def _clean_file(self, job: ItemJob, version: Version) -> bytes:
        assert version.asset_id is not None
        data, _ = await self.calls.fetch(job.operation.business_id, version.asset_id,
                                         "version_unavailable")
        return data


_MAKERS: dict[Work, Maker] = {
    Work.NEW_VISUAL: Makers._new_visual,
    Work.EDIT_VISUAL: Makers._edit_visual,
    Work.WRITE_COPY: Makers._write_copy,
    Work.CROP: Makers._redraw,
    Work.OVERLAY: Makers._redraw,
    Work.RESTORE: Makers._restore,
    Work.EDIT_COPY: Makers._edit_copy,
}


__all__ = ["EMPHASIS", "Facts", "Made", "Makers"]
