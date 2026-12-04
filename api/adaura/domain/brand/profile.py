"""The brand profile a business keeps (FR-016 to FR-020). Pure: no I/O.

Onboarding may be saved incomplete. A profile becomes ``complete`` only when every FR-017
field is present, because the first campaign draft snapshots the complete brand.
"""

from dataclasses import dataclass, fields
from datetime import datetime
from decimal import Decimal
from enum import StrEnum


class SetupState(StrEnum):
    NOT_STARTED = "not_started"
    DEFERRED = "deferred"
    COMPLETE = "complete"


class CopyLanguage(StrEnum):
    ENGLISH = "english"
    URDU = "urdu"
    ROMAN_URDU = "roman_urdu"


class VisualTreatment(StrEnum):
    STUDIO = "studio"
    LIFESTYLE = "lifestyle"
    PROMOTIONAL = "promotional"


@dataclass(frozen=True)
class BrandFields:
    brand_name: str | None = None
    fashion_category: str | None = None
    product_description: str | None = None
    target_audience: str | None = None
    primary_market: str | None = None
    copy_language: CopyLanguage | None = None
    brand_voice: str | None = None
    visual_treatment: VisualTreatment | None = None
    accent_color: str | None = None
    monthly_budget: Decimal | None = None


FIELD_NAMES: tuple[str, ...] = tuple(field.name for field in fields(BrandFields))

# FR-017 plus the product context the PRD lists. The accent color stays optional.
REQUIRED_FOR_COMPLETE: tuple[str, ...] = (
    "brand_name",
    "fashion_category",
    "product_description",
    "target_audience",
    "primary_market",
    "copy_language",
    "brand_voice",
    "visual_treatment",
    "monthly_budget",
)


@dataclass(frozen=True)
class BrandState:
    fields: BrandFields
    setup_state: SetupState
    return_step: int | None
    revision: int
    version: int
    updated_at: datetime | None = None


def missing_fields(brand: BrandFields) -> list[str]:
    """Required keys with no value, in the order the onboarding steps ask for them."""
    return [name for name in REQUIRED_FOR_COMPLETE if getattr(brand, name) is None]
