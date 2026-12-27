"""The model library (FR-042, D2, D35).

A model is an uploaded photo with a recorded consent, or an image generated from a short
description. Generating one is a paid background job: the answer is 202 with the job, and the
model row shows ``generating`` until the worker finishes it. Every ID is resolved inside the
caller's business; another business's model is a plain 404.
"""

from datetime import datetime
from typing import Annotated
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.models import ModelStore
from adaura.adapters.quotes import PaidRefused
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import (
    EDITORS,
    GENERATIONS,
    READS,
    WRITES,
    WritableMember,
    run_idempotent,
)
from adaura.api.errors import ApiError
from adaura.api.paid import paid_gate, paid_refused
from adaura.domain.ai_models import AiJob
from adaura.domain.creative.models import (
    CONSENT_TEXT,
    CONSENT_VERSION,
    MAX_APPEARANCE,
    MAX_DIRECTION,
    MAX_NAME,
    FashionModel,
    ModelRefused,
    ModelSource,
    ModelStatus,
    Pose,
    failure_message,
)
from adaura.domain.identity.roles import Capability, can

router = APIRouter(prefix="/v1", tags=["models"])

CurrentMember = Annotated[Member, Depends(current_member)]


class ConsentOut(BaseModel):
    """The statement a member must confirm before a photo of a person is used."""

    statement_version: str
    text: str


class DescriptionOut(BaseModel):
    appearance: str | None
    pose: Pose
    direction: str


class ModelOut(BaseModel):
    id: UUID
    display_name: str
    source: ModelSource
    status: ModelStatus
    asset_id: UUID | None
    description: DescriptionOut | None
    failure_code: str | None
    failure_message: str | None
    job_id: UUID | None
    archived_at: datetime | None
    revision: int
    created_at: datetime
    # Ready, with an image, and not archived: what a campaign can select.
    usable: bool


class ModelsResponse(BaseModel):
    models: list[ModelOut]
    can_edit: bool


class ConsentIn(BaseModel):
    statement_version: Annotated[str, Field(max_length=40)]
    confirmed: bool


class UploadModelRequest(BaseModel):
    asset_id: UUID
    # The limits here only bound the request; the rules and their answers are in the domain.
    display_name: Annotated[str, Field(max_length=4 * MAX_NAME)]
    consent: ConsentIn


class GenerateModelRequest(BaseModel):
    display_name: Annotated[str, Field(max_length=4 * MAX_NAME)]
    appearance: Annotated[str | None, Field(max_length=4 * MAX_APPEARANCE)] = None
    pose: Annotated[str, Field(max_length=40)]
    direction: Annotated[str, Field(max_length=4 * MAX_DIRECTION)]
    # The rate version from the quote. When sent, a changed rate is refused, not charged.
    rate_version: Annotated[int | None, Field(ge=1)] = None


class GenerateModelOut(BaseModel):
    model: ModelOut
    job_id: UUID


class ArchiveModelRequest(BaseModel):
    expected_revision: Annotated[int, Field(ge=1)]


_REFUSALS: dict[str, tuple[int, str]] = {
    "consent_required": (422, "Confirm the consent statement before using this photo."),
    "invalid_name": (422, "Give the model a name of 1 to 80 characters, without links."),
    "invalid_description": (422, "Check the description: choose a pose and describe the "
                                 "model in up to 500 characters, without links."),
    "asset_not_usable": (422, "Choose a checked model photo that no other model uses."),
    "not_found": (404, "That model is not available."),
    "stale_revision": (409, "The model changed since you loaded it. Reload and try again."),
    "model_not_ready": (409, "That model is not ready to use."),
    "already_archived": (409, "That model is already archived."),
}
_FIELDS = {"consent_required": "consent", "invalid_name": "display_name",
           "invalid_description": "direction", "asset_not_usable": "asset_id"}


def _store(request: Request) -> ModelStore:
    store: ModelStore | None = getattr(request.app.state, "models", None)
    if store is None:
        raise ApiError(503, "models_unavailable", "Models are not available right now.")
    return store


def model_refused(refusal: ModelRefused) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    field = _FIELDS.get(refusal.code)
    return ApiError(status, refusal.code, message,
                    extra={"field_errors": {field: message}} if field else None)


def model_out(model: FashionModel) -> ModelOut:
    described = model.description
    return ModelOut(
        id=model.id,
        display_name=model.display_name,
        source=model.source,
        status=model.status,
        asset_id=model.asset_id,
        description=(DescriptionOut(appearance=described.appearance, pose=described.pose,
                                    direction=described.direction) if described else None),
        failure_code=model.failure_code,
        failure_message=failure_message(model.failure_code),
        job_id=model.job_id,
        archived_at=model.archived_at,
        revision=model.revision,
        created_at=model.created_at,
        usable=model.usable,
    )


@router.get("/models/consent", response_model=ConsentOut, dependencies=READS)
async def get_model_consent(member: CurrentMember) -> ConsentOut:
    """The consent statement to show before a model photo is used, with its version."""
    return ConsentOut(statement_version=CONSENT_VERSION, text=CONSENT_TEXT)


@router.post("/models/upload", response_model=ModelOut, status_code=201,
             dependencies=WRITES + EDITORS)
async def upload_model(request: Request, upload: UploadModelRequest,
                       member: WritableMember) -> JSONResponse:
    """Add a model from a checked model photo. The consent is recorded with who confirmed it."""
    store = _store(request)

    async def handler() -> tuple[int, ModelOut]:
        try:
            model = await store.upload(member, upload.asset_id, upload.display_name,
                                       upload.consent.statement_version,
                                       upload.consent.confirmed)
        except ModelRefused as refusal:
            raise model_refused(refusal) from refusal
        except psycopg.errors.Error as error:
            # The database's own rule, reached only by a race the asset lock should prevent.
            if error.sqlstate in ("23514", "23505", "23503"):
                raise model_refused(ModelRefused("asset_not_usable")) from error
            raise
        return 201, model_out(model)

    return await run_idempotent(request, member, "models.upload", upload, handler)


@router.post("/models/generate", response_model=GenerateModelOut, status_code=202,
             dependencies=GENERATIONS + EDITORS)
async def generate_model(request: Request, wanted: GenerateModelRequest,
                         member: WritableMember) -> JSONResponse:
    """Generate a model from a description. Credits are held before any work starts."""
    store = _store(request)

    async def handler() -> tuple[int, GenerateModelOut]:
        gate = paid_gate(request, wanted.rate_version, AiJob.FASHION_MODEL)
        try:
            model, job_id = await store.generate(member, wanted.display_name, wanted.appearance,
                                                 wanted.pose, wanted.direction, gate)
        except ModelRefused as refusal:
            raise model_refused(refusal) from refusal
        except PaidRefused as refusal:
            raise paid_refused(refusal) from refusal
        return 202, GenerateModelOut(model=model_out(model), job_id=job_id)

    return await run_idempotent(request, member, "models.generate", wanted, handler)


@router.get("/models", response_model=ModelsResponse, dependencies=READS)
async def list_models(request: Request, member: CurrentMember,
                      include_archived: bool = False) -> ModelsResponse:
    """The business's models, newest first."""
    models = await _store(request).list(member, include_archived)
    return ModelsResponse(models=[model_out(m) for m in models],
                          can_edit=can(member.role, Capability.EDIT_BRAND_AND_DRAFTS))


@router.get("/models/{model_id}", response_model=ModelOut, dependencies=READS)
async def get_model(request: Request, model_id: UUID, member: CurrentMember) -> ModelOut:
    model = await _store(request).get(member, model_id)
    if model is None:
        raise model_refused(ModelRefused("not_found"))
    return model_out(model)


@router.post("/models/{model_id}/archive", response_model=ModelOut,
             dependencies=WRITES + EDITORS)
async def archive_model(request: Request, model_id: UUID, change: ArchiveModelRequest,
                        member: WritableMember) -> JSONResponse:
    """Archive a model. Fittings made with it in campaigns still being edited are superseded,
    and its files are deleted 30 days later."""
    store = _store(request)

    async def handler() -> tuple[int, ModelOut]:
        try:
            model = await store.archive(member, model_id, change.expected_revision)
        except ModelRefused as refusal:
            raise model_refused(refusal) from refusal
        return 200, model_out(model)

    payload = {"model_id": str(model_id), **change.model_dump()}
    return await run_idempotent(request, member, "models.archive", payload, handler)
