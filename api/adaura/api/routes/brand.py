"""Guided onboarding and the brand profile (FR-016 to FR-020)."""

from datetime import datetime
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from adaura.adapters.brand import BrandStore
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import EDITORS, READS, WRITES, WritableMember
from adaura.api.errors import ApiError
from adaura.domain.brand.profile import (
    BrandState,
    CopyLanguage,
    SetupState,
    VisualTreatment,
    missing_fields,
)
from adaura.domain.brand.rules import BrandRefused, SaveAction, plan_save
from adaura.domain.identity.roles import Capability, can

router = APIRouter(prefix="/v1", tags=["brand"])

CurrentMember = Annotated[Member, Depends(current_member)]


class BrandFieldsModel(BaseModel):
    """Every field is optional so a partial draft can be saved and resumed."""

    brand_name: str | None = Field(default=None, max_length=120)
    fashion_category: str | None = Field(default=None, max_length=80)
    product_description: str | None = Field(default=None, max_length=2000)
    target_audience: str | None = Field(default=None, max_length=2000)
    primary_market: str | None = Field(default=None, max_length=200)
    copy_language: CopyLanguage | None = None
    brand_voice: str | None = Field(default=None, max_length=80)
    visual_treatment: VisualTreatment | None = None
    accent_color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    monthly_budget: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)


class BrandResponse(BaseModel):
    fields: BrandFieldsModel
    setup_state: SetupState
    return_step: int | None
    missing_fields: list[str]
    is_complete: bool
    revision: int
    version: int
    can_edit: bool
    updated_at: datetime | None


class SaveBrandRequest(BaseModel):
    fields: BrandFieldsModel = Field(default_factory=BrandFieldsModel)
    action: SaveAction = "save"
    return_step: int | None = Field(default=None, ge=1, le=4)
    expected_revision: int = Field(ge=0)


_REFUSALS: dict[str, tuple[int, str]] = {
    "forbidden": (403, "Only an Owner or Editor can change the brand profile."),
    "stale_revision": (409, "The brand profile changed since you loaded it. Reload and try again."),
    "incomplete": (422, "Complete the required brand details first."),
}


def _store(request: Request) -> BrandStore:
    store: BrandStore | None = getattr(request.app.state, "brand", None)
    if store is None:
        raise ApiError(503, "brand_unavailable", "The brand profile is not available right now.")
    return store


def _out(state: BrandState, member: Member) -> BrandResponse:
    missing = missing_fields(state.fields)
    return BrandResponse(
        fields=BrandFieldsModel(**vars(state.fields)),
        setup_state=state.setup_state,
        return_step=state.return_step,
        missing_fields=missing,
        is_complete=state.setup_state is SetupState.COMPLETE,
        revision=state.revision,
        version=state.version,
        can_edit=can(member.role, Capability.EDIT_BRAND_AND_DRAFTS),
        updated_at=state.updated_at,
    )


@router.get("/brand", response_model=BrandResponse, dependencies=READS)
async def get_brand(request: Request, member: CurrentMember) -> BrandResponse:
    return _out(await _store(request).get(member), member)


@router.put("/brand", response_model=BrandResponse, dependencies=WRITES + EDITORS)
async def save_brand(
    request: Request, change: SaveBrandRequest, member: WritableMember
) -> BrandResponse:
    store = _store(request)
    current = await store.get(member)
    try:
        plan = plan_save(
            current,
            change.fields.model_dump(exclude_unset=True),
            change.action,
            change.expected_revision,
            change.return_step,
            member.role,
        )
        saved = await store.save(member, plan, change.expected_revision)
    except BrandRefused as refusal:
        extra: dict[str, object] = {}
        if refusal.code == "stale_revision":
            # A concurrent save may have landed after the first read, so read again.
            extra["current_revision"] = (await store.get(member)).revision
        if refusal.code == "incomplete":
            extra["field_errors"] = {name: "This field is required." for name in refusal.missing}
        status, message = _REFUSALS[refusal.code]
        raise ApiError(status, refusal.code, message, extra=extra) from refusal
    return _out(saved, member)
