"""Fittings: a campaign's main product image shown on its selected model (FR-042, D2, D35).

Pure: no I/O. A fitting is generated for one exact pair of inputs, named by a fingerprint. An
Owner or Editor accepts or rejects the result. When the model or the main image changes, the
fingerprint no longer matches and the fitting is stale: it cannot be accepted and no longer
makes the campaign ready.
"""

import hashlib
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID

from adaura.domain.creative.models import FashionModel

ON_MODEL = "on_model"
PRODUCT_ONLY = "product_only"


class FittingStatus(StrEnum):
    GENERATING = "generating"
    GENERATED = "generated"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    SUPERSEDED = "superseded"
    FAILED = "failed"


class Decision(StrEnum):
    ACCEPTED = "accepted"
    REJECTED = "rejected"


# A fitting a member can still act on or that still counts for the campaign.
LIVE = frozenset({FittingStatus.GENERATED, FittingStatus.ACCEPTED})

Missing = Literal["model", "product_image", "fitting"]
FittingRefusal = Literal[
    "not_found", "not_on_model", "fitting_inputs_missing", "fitting_in_progress",
    "content_locked", "already_decided", "fitting_stale", "not_decidable", "stale_revision",
    "forbidden", "generation_in_progress",
]


class FittingRefused(Exception):
    def __init__(self, code: FittingRefusal, missing: tuple[Missing, ...] = ()) -> None:
        super().__init__(code)
        self.code: FittingRefusal = code
        self.missing = missing


@dataclass(frozen=True)
class Fitting:
    id: UUID
    campaign_id: UUID
    model_id: UUID
    product_asset_id: UUID
    input_fingerprint: str
    status: FittingStatus
    result_asset_id: UUID | None
    failure_code: str | None
    job_id: UUID
    decided_by: UUID | None
    decided_at: datetime | None
    revision: int
    created_at: datetime


@dataclass(frozen=True)
class Readiness:
    """Whether the campaign has what content generation needs from this step."""

    ready: bool
    missing: tuple[Missing, ...]
    accepted_fitting_id: UUID | None = None


def fitting_fingerprint(model_id: UUID, model_asset_id: UUID, product_asset_id: UUID) -> str:
    """Names the exact inputs of a fitting. The model's image is part of it, so a fitting can
    never be matched to a different picture of the same model."""
    text = f"fitting.v1|{model_id}|{model_asset_id}|{product_asset_id}"
    return hashlib.sha256(text.encode()).hexdigest()


def current_fingerprint(model: FashionModel | None, primary_image: UUID | None) -> str | None:
    """The fingerprint a fitting must carry to match the campaign now, or None when the
    campaign has no usable model or no main image."""
    if model is None or not model.usable or model.asset_id is None or primary_image is None:
        return None
    return fitting_fingerprint(model.id, model.asset_id, primary_image)


def _missing_inputs(model: FashionModel | None, primary_image: UUID | None) -> tuple[Missing, ...]:
    missing: list[Missing] = []
    if model is None or not model.usable:
        missing.append("model")
    if primary_image is None:
        missing.append("product_image")
    return tuple(missing)


def readiness(mode: str, model: FashionModel | None, primary_image: UUID | None,
              fittings: Iterable[Fitting]) -> Readiness:
    """Product-only campaigns skip this step. An on-model campaign needs a usable model, a
    main product image and an accepted fitting made from exactly those two."""
    if mode != ON_MODEL:
        return Readiness(True, ())
    missing = _missing_inputs(model, primary_image)
    fingerprint = current_fingerprint(model, primary_image)
    accepted = next(
        (fitting for fitting in fittings
         if fitting.status is FittingStatus.ACCEPTED and fingerprint is not None
         and fitting.input_fingerprint == fingerprint),
        None,
    )
    if accepted is None:
        return Readiness(False, (*missing, "fitting"))
    return Readiness(True, (), accepted.id)


def request_fitting(mode: str, editable: bool, model: FashionModel | None,
                    primary_image: UUID | None, fittings: Iterable[Fitting]) -> str:
    """The fingerprint of the fitting to generate, or the reason there cannot be one now."""
    if not editable:
        raise FittingRefused("content_locked")
    if mode != ON_MODEL:
        raise FittingRefused("not_on_model")
    fingerprint = current_fingerprint(model, primary_image)
    if fingerprint is None:
        raise FittingRefused("fitting_inputs_missing", _missing_inputs(model, primary_image))
    if any(fitting.status is FittingStatus.GENERATING for fitting in fittings):
        raise FittingRefused("fitting_in_progress")
    return fingerprint


def decide(status: FittingStatus, decision: Decision, *, is_current: bool) -> FittingStatus:
    """A generated fitting is decided once. Accepting needs it to match the campaign's current
    model and main image; rejecting a stale one is harmless and allowed."""
    if status in (FittingStatus.ACCEPTED, FittingStatus.REJECTED):
        raise FittingRefused("already_decided")
    if status is FittingStatus.SUPERSEDED:
        raise FittingRefused("fitting_stale")
    if status is not FittingStatus.GENERATED:
        raise FittingRefused("not_decidable")
    if decision is Decision.ACCEPTED and not is_current:
        raise FittingRefused("fitting_stale")
    return FittingStatus(decision.value)


def stale_fittings(fittings: Iterable[Fitting], fingerprint: str | None) -> tuple[UUID, ...]:
    """Generated or accepted fittings that no longer match the campaign and must be marked
    superseded. A running one is left to its worker, which rechecks the inputs itself."""
    return tuple(fitting.id for fitting in fittings
                 if fitting.status in LIVE and fitting.input_fingerprint != fingerprint)


def superseded_by_acceptance(fittings: Iterable[Fitting], accepted_id: UUID) -> tuple[UUID, ...]:
    """A campaign has one accepted fitting: accepting another replaces the earlier one."""
    return tuple(fitting.id for fitting in fittings
                 if fitting.status is FittingStatus.ACCEPTED and fitting.id != accepted_id)
