"""Campaign records: drafts, eligible edits, fast-launch prefill and list cursors.
FR-020, FR-024, FR-030, FR-032, FR-092, FR-093, FR-095. Pure: no I/O.

Edit eligibility (FR-095), checked on the server before any write:

- Owner and Editor may edit; a Viewer may not (``Capability.EDIT_BRAND_AND_DRAFTS``).
- Draft and Review: every field. In Review a *material* change (objective, product or
  presentation mode) returns the campaign to Draft so the plan is made again (lifecycle
  "Review -> Draft for replanning"); a name change is not material.
- Submitted to Paused: only the internal name. Live spend, targeting and content change
  through versioned operations (G4/G5), never by editing the record.
- Completed: nothing.
"""

import base64
import binascii
import json
from dataclasses import dataclass, replace
from datetime import datetime
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID

from adaura.domain.brand.profile import BrandFields
from adaura.domain.campaigns.lifecycle import PRE_PUBLISH, TERMINAL, CampaignStatus
from adaura.domain.identity.roles import Capability, MemberRole, can


class Objective(StrEnum):
    """D25 working default: a subset of Meta's outcome objectives for a single-image Feed ad."""

    AWARENESS = "awareness"
    TRAFFIC = "traffic"
    ENGAGEMENT = "engagement"
    SALES = "sales"


class PresentationMode(StrEnum):
    ON_MODEL = "on_model"
    PRODUCT_ONLY = "product_only"


EDITABLE_FIELDS: tuple[str, ...] = (
    "name",
    "objective",
    "product_name",
    "product_description",
    "presentation_mode",
)
MATERIAL_FIELDS = frozenset({"objective", "product_name", "product_description",
                             "presentation_mode"})
LIVE_EDITABLE = frozenset({"name"})

REQUIRED_FIELDS = frozenset({"name", "objective", "product_name", "presentation_mode"})

RefusalCode = Literal["forbidden", "stale_revision", "not_editable", "brand_incomplete",
                      "invalid_cursor", "required", "invalid_value", "plan_in_progress",
                      "generation_in_progress"]

# Stages that hold a plan, its approval or content made from it. A material edit there sends
# the campaign back to the brief and withdraws every approval, G1 and G2 (FR-095, D29, D42),
# which also makes the generated sets stale. During drafting or generation it waits.
PLANNED_STAGES = frozenset({"plan_review", "creative_input", "content_review",
                            "content_approved"})
DRAFTING_STAGE = "planning"
GENERATING_STAGE = "generating"


class CampaignRefused(Exception):
    def __init__(self, code: RefusalCode, fields: tuple[str, ...] = (),
                 status: CampaignStatus | None = None) -> None:
        super().__init__(code)
        self.code: RefusalCode = code
        self.fields = fields
        self.status = status


@dataclass(frozen=True)
class CampaignInputs:
    name: str
    objective: Objective
    product_name: str
    product_description: str | None
    presentation_mode: PresentationMode


@dataclass(frozen=True)
class Campaign:
    id: UUID
    inputs: CampaignInputs
    status: CampaignStatus
    stage: str
    revision: int
    brand_version_id: UUID
    brand_version: int
    created_by: UUID
    updated_by: UUID | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class EditPlan:
    inputs: CampaignInputs
    status: CampaignStatus
    changed: tuple[str, ...]
    stage: str = "brief"
    withdraw_approvals: bool = False


_ENUMS: dict[str, type[StrEnum]] = {"objective": Objective,
                                     "presentation_mode": PresentationMode}


def _clean(value: Any) -> Any:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    return value


def normalize_inputs(inputs: CampaignInputs) -> CampaignInputs:
    """Trim text; a blank optional description becomes ``None``."""
    return replace(
        inputs,
        name=inputs.name.strip(),
        product_name=inputs.product_name.strip(),
        product_description=_clean(inputs.product_description),
    )


def check_can_create(role: MemberRole, brand_complete: bool) -> None:
    """Draft creation needs the edit capability and a complete brand (FR-017, FR-024)."""
    if not can(role, Capability.EDIT_BRAND_AND_DRAFTS):
        raise CampaignRefused("forbidden")
    if not brand_complete:
        raise CampaignRefused("brand_incomplete")


def editable_fields(status: CampaignStatus) -> frozenset[str]:
    if status in TERMINAL:
        return frozenset()
    if status in PRE_PUBLISH:
        return frozenset(EDITABLE_FIELDS)
    return LIVE_EDITABLE


def plan_edit(
    current: Campaign,
    changes: dict[str, Any],
    expected_revision: int,
    role: MemberRole,
) -> EditPlan:
    """Decide the edited record, or raise ``CampaignRefused`` before anything is written."""
    if not can(role, Capability.EDIT_BRAND_AND_DRAFTS):
        raise CampaignRefused("forbidden")
    if expected_revision != current.revision:
        raise CampaignRefused("stale_revision")

    proposed = {name: _clean(value) for name, value in changes.items() if name in EDITABLE_FIELDS}
    unknown = []
    for name, kind in _ENUMS.items():
        if proposed.get(name) is not None:
            try:
                proposed[name] = kind(proposed[name])
            except ValueError:
                unknown.append(name)
    if unknown:
        raise CampaignRefused("invalid_value", tuple(unknown))
    cleared = tuple(name for name in EDITABLE_FIELDS
                    if name in REQUIRED_FIELDS and name in proposed and proposed[name] is None)
    if cleared:
        raise CampaignRefused("required", cleared)
    changed = tuple(
        name for name in EDITABLE_FIELDS
        if name in proposed and proposed[name] != getattr(current.inputs, name)
    )
    blocked = tuple(name for name in changed if name not in editable_fields(current.status))
    if blocked:
        raise CampaignRefused("not_editable", blocked, current.status)

    material = bool(MATERIAL_FIELDS.intersection(changed))
    if material and current.stage == DRAFTING_STAGE:
        raise CampaignRefused("plan_in_progress", tuple(n for n in changed
                                                        if n in MATERIAL_FIELDS))
    if material and current.stage == GENERATING_STAGE:
        raise CampaignRefused("generation_in_progress",
                              tuple(n for n in changed if n in MATERIAL_FIELDS))
    inputs = replace(current.inputs, **{name: proposed[name] for name in changed})
    status = current.status
    if status is CampaignStatus.REVIEW and material:
        status = CampaignStatus.DRAFT
    stage = current.stage
    withdraw = material and stage in PLANNED_STAGES
    if withdraw:
        stage = "brief"
    return EditPlan(inputs, status, changed, stage, withdraw)


# --- Fast launch (FR-032) -------------------------------------------------------------------

Source = Literal["brand", "history"]


@dataclass(frozen=True)
class Prefill:
    """Suggested values the user confirms or changes. Nothing is saved."""

    name: str | None
    objective: Objective | None
    product_name: str | None
    product_description: str | None
    presentation_mode: PresentationMode | None
    sources: dict[str, Source]
    based_on_campaign_id: UUID | None


def prefill(brand: BrandFields, latest: Campaign | None, today: datetime) -> Prefill:
    """Suggest a draft from the current brand and the most recent campaign of this business.
    With no history, only brand-derived fields are filled."""
    sources: dict[str, Source] = {}
    description = brand.product_description
    if description:
        sources["product_description"] = "brand"
    elif latest is not None and latest.inputs.product_description:
        description = latest.inputs.product_description
        sources["product_description"] = "history"

    name = None
    if brand.brand_name:
        name = f"{brand.brand_name} {today:%B %Y}"
        sources["name"] = "brand"

    objective = product_name = mode = None
    if latest is not None:
        objective = latest.inputs.objective
        product_name = latest.inputs.product_name
        mode = latest.inputs.presentation_mode
        sources.update(objective="history", product_name="history",
                       presentation_mode="history")
    return Prefill(
        name=name,
        objective=objective,
        product_name=product_name,
        product_description=description,
        presentation_mode=mode,
        sources=sources,
        based_on_campaign_id=latest.id if latest else None,
    )


# --- List cursor (FR-092) -------------------------------------------------------------------


@dataclass(frozen=True)
class Cursor:
    """Position after the last row of a page: newest ``updated_at`` first, then ``id``."""

    updated_at: datetime
    id: UUID


def encode_cursor(cursor: Cursor) -> str:
    raw = json.dumps({"u": cursor.updated_at.isoformat(), "i": str(cursor.id)})
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_cursor(token: str) -> Cursor:
    """Parse an opaque cursor; anything malformed is ``invalid_cursor``."""
    try:
        padded = token + "=" * (-len(token) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode()))
        updated = datetime.fromisoformat(data["u"])
        if updated.tzinfo is None:
            raise ValueError("naive timestamp")
        return Cursor(updated, UUID(data["i"]))
    except (binascii.Error, ValueError, KeyError, TypeError, UnicodeDecodeError) as error:
        raise CampaignRefused("invalid_cursor") from error
