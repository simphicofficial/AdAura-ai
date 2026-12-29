"""Campaign plans and their validation before G1 (FR-025–029, D29, D30).

A plan (brief) is versioned and immutable. Each version is checked before anyone can approve
it, and its fingerprint binds a G1 decision to the exact content that was reviewed.

Validation rules:
- Placement is Facebook Feed single image only (FR-026).
- The campaign starts no earlier than tomorrow on the business's local date and lasts at most
  90 days (D30).
- Phases cover the campaign in order without overlapping, and each names a cadence (FR-027).
- Budget amounts are integers in minor units with a currency. The phase allocations add up to
  the total spend: the lifetime budget, or the daily budget times the number of days (FR-028).
"""

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field, replace
from datetime import date, timedelta
from typing import Any, Literal
from uuid import UUID

from adaura.domain.campaigns.campaigns import Objective, total_spend
from adaura.domain.planning.occasions import OccasionRefused, Region, normalize_hashtag

PLACEMENT = "facebook_feed"
MAX_DAYS = 90
MAX_PHASES = 6
MAX_HASHTAGS = 10
MAX_BUDGET_MINOR = 10**12
CURRENCIES = frozenset({"PKR", "INR", "BDT", "USD"})
REGION_CURRENCY = {Region.PK: "PKR", Region.IN: "INR", Region.BD: "BDT"}
BudgetKind = Literal["daily", "lifetime"]


class PlanInvalid(Exception):
    """The plan breaks one or more rules. ``issues`` maps a field path to a plain reason."""

    def __init__(self, issues: Mapping[str, str]) -> None:
        super().__init__(", ".join(sorted(issues)))
        self.issues = dict(issues)


@dataclass(frozen=True)
class Budget:
    amount_minor: int
    currency: str
    kind: BudgetKind


@dataclass(frozen=True)
class Phase:
    name: str
    starts_on: date
    ends_on: date
    ads_per_week: int
    allocation_minor: int
    focus: str


@dataclass(frozen=True)
class OccasionRef:
    occasion_id: UUID
    custom: bool
    occurrence: str
    name: str
    date: date


@dataclass(frozen=True)
class Brief:
    objective: Objective
    audience: str
    key_message: str
    tone: str
    starts_on: date
    ends_on: date
    budget: Budget
    phases: tuple[Phase, ...]
    hashtags: tuple[str, ...] = ()
    occasion: OccasionRef | None = None
    rationale: str = ""
    placement: str = PLACEMENT

    @property
    def days(self) -> int:
        return (self.ends_on - self.starts_on).days + 1

    @property
    def total_minor(self) -> int:
        """Planned spend for the whole campaign."""
        return total_spend(self.budget.kind, self.budget.amount_minor, self.days)


# Validation ----------------------------------------------------------------------------------

_TEXT_LIMITS = {"audience": 500, "key_message": 300, "tone": 120, "rationale": 1000}


def _text(issues: dict[str, str], name: str, value: str, required: bool = True) -> None:
    if required and not value.strip():
        issues[name] = "Required."
    elif len(value) > _TEXT_LIMITS[name]:
        issues[name] = f"At most {_TEXT_LIMITS[name]} characters."


def validate(brief: Brief, today: date) -> Brief:
    """The brief with hashtags normalized, or ``PlanInvalid`` listing every problem."""
    issues: dict[str, str] = {}
    if brief.placement != PLACEMENT:
        issues["placement"] = "Only Facebook Feed single-image ads are supported."
    for name in ("audience", "key_message", "tone"):
        _text(issues, name, getattr(brief, name))
    _text(issues, "rationale", brief.rationale, required=False)

    if brief.starts_on <= today:
        issues["starts_on"] = "Start on a future date."
    if brief.ends_on < brief.starts_on:
        issues["ends_on"] = "End on or after the start date."
    elif brief.days > MAX_DAYS + 1:
        issues["ends_on"] = f"A campaign can run for at most {MAX_DAYS} days."

    budget = brief.budget
    if budget.currency not in CURRENCIES:
        issues["budget.currency"] = "Use PKR, INR, BDT or USD."
    if not 1 <= budget.amount_minor <= MAX_BUDGET_MINOR:
        issues["budget.amount_minor"] = "Enter a positive amount."
    if budget.kind not in ("daily", "lifetime"):
        issues["budget.kind"] = "Choose daily or lifetime."

    if not 1 <= len(brief.phases) <= MAX_PHASES:
        issues["phases"] = f"Plan 1 to {MAX_PHASES} phases."
    else:
        expected_start = brief.starts_on
        for i, phase in enumerate(brief.phases):
            where = f"phases.{i}"
            if not phase.name.strip() or len(phase.name) > 60:
                issues[f"{where}.name"] = "Name the phase in at most 60 characters."
            if len(phase.focus) > 300:
                issues[f"{where}.focus"] = "At most 300 characters."
            if phase.starts_on != expected_start or phase.ends_on < phase.starts_on:
                issues[f"{where}.starts_on"] = "Phases must follow each other without gaps."
            if not 1 <= phase.ads_per_week <= 14:
                issues[f"{where}.ads_per_week"] = "Between 1 and 14 ads a week."
            if phase.allocation_minor < 1:
                issues[f"{where}.allocation_minor"] = "Each phase needs part of the budget."
            expected_start = phase.ends_on + timedelta(days=1)
        if expected_start != brief.ends_on + timedelta(days=1):
            issues["phases"] = "Phases must end on the campaign's last day."
        allocated = sum(p.allocation_minor for p in brief.phases)
        if "budget.amount_minor" not in issues and allocated != brief.total_minor:
            issues["phases.allocation"] = (
                f"Phase allocations add up to {allocated}, not the planned {brief.total_minor}.")

    hashtags: list[str] = []
    for tag in brief.hashtags:
        try:
            normalized = normalize_hashtag(tag)
        except OccasionRefused:
            issues["hashtags"] = "Hashtags are one word each, up to 40 letters or digits."
            break
        if normalized.lower() not in {h.lower() for h in hashtags}:
            hashtags.append(normalized)
    if len(hashtags) > MAX_HASHTAGS:
        issues["hashtags"] = f"At most {MAX_HASHTAGS} hashtags."

    if issues:
        raise PlanInvalid(issues)
    return replace(brief, hashtags=tuple(hashtags), audience=brief.audience.strip(),
                   key_message=brief.key_message.strip(), tone=brief.tone.strip(),
                   rationale=brief.rationale.strip())


# Serialization and fingerprint ---------------------------------------------------------------

def to_document(brief: Brief) -> dict[str, Any]:
    """JSON-ready form, stored in ``plan_versions.brief`` and hashed for the fingerprint."""
    def encode(value: Any) -> Any:
        if isinstance(value, date):
            return value.isoformat()
        if isinstance(value, UUID):
            return str(value)
        if isinstance(value, Objective):
            return value.value
        if isinstance(value, dict):
            return {k: encode(v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [encode(v) for v in value]
        return value

    document: dict[str, Any] = encode(asdict(brief))
    return document


def from_document(doc: Mapping[str, Any]) -> Brief:
    """Parse a stored or model-produced document. Raises ``PlanInvalid`` on a bad shape."""
    try:
        occasion = doc.get("occasion")
        return Brief(
            objective=Objective(doc["objective"]),
            audience=str(doc["audience"]),
            key_message=str(doc["key_message"]),
            tone=str(doc["tone"]),
            starts_on=date.fromisoformat(doc["starts_on"]),
            ends_on=date.fromisoformat(doc["ends_on"]),
            budget=Budget(int(doc["budget"]["amount_minor"]), str(doc["budget"]["currency"]),
                          doc["budget"]["kind"]),
            phases=tuple(
                Phase(str(p["name"]), date.fromisoformat(p["starts_on"]),
                      date.fromisoformat(p["ends_on"]), int(p["ads_per_week"]),
                      int(p["allocation_minor"]), str(p.get("focus", "")))
                for p in doc["phases"]
            ),
            hashtags=tuple(str(h) for h in doc.get("hashtags", ())),
            occasion=None if not occasion else OccasionRef(
                UUID(occasion["occasion_id"]), bool(occasion["custom"]),
                str(occasion["occurrence"]), str(occasion["name"]),
                date.fromisoformat(occasion["date"])),
            rationale=str(doc.get("rationale", "")),
            placement=str(doc.get("placement", PLACEMENT)),
        )
    except (KeyError, TypeError, ValueError, AttributeError) as error:
        reason = f"The plan is incomplete or malformed ({type(error).__name__})."
        raise PlanInvalid({"brief": reason}) from error


def fingerprint(brief: Brief) -> str:
    canonical = json.dumps(to_document(brief), sort_keys=True, separators=(",", ":"),
                           ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


# Edits (FR-029) ------------------------------------------------------------------------------

EDITABLE = frozenset({"audience", "key_message", "tone", "starts_on", "ends_on", "budget",
                      "phases", "hashtags"})


def apply_edit(current: Brief, changes: Mapping[str, Any]) -> Brief:
    """A new brief with the sent fields replaced. Unknown fields are refused."""
    unknown = set(changes) - EDITABLE
    if unknown:
        raise PlanInvalid({name: "This field cannot be edited." for name in sorted(unknown)})
    merged = {**to_document(current), **changes}
    return from_document(merged)


# Planner input -------------------------------------------------------------------------------

@dataclass(frozen=True)
class PlanRequest:
    """What the person asked for when starting a plan. Every field is optional guidance."""

    occasion_id: UUID | None = None
    occurrence: str | None = None
    starts_on: date | None = None
    budget_minor: int | None = None
    budget_kind: BudgetKind | None = None
    currency: str | None = None
    notes: str | None = None
    audience: str | None = None
    # How many days to run. An occasion still decides the last day.
    days: int | None = None

    def over(self, earlier: "PlanRequest") -> "PlanRequest":
        """This request, completed by an earlier one where it says nothing."""
        said = {name: value for name, value in vars(self).items() if value is not None}
        if self.occasion_id is not None:  # a date belongs to its own occasion
            said["occurrence"] = self.occurrence
        return replace(earlier, **said)

    def to_payload(self) -> dict[str, Any]:
        return {k: (v.isoformat() if isinstance(v, date) else str(v) if isinstance(v, UUID)
                    else v) for k, v in asdict(self).items() if v is not None}

    @classmethod
    def from_payload(cls, raw: Mapping[str, Any]) -> "PlanRequest":
        return cls(
            occasion_id=UUID(raw["occasion_id"]) if raw.get("occasion_id") else None,
            occurrence=raw.get("occurrence"),
            starts_on=date.fromisoformat(raw["starts_on"]) if raw.get("starts_on") else None,
            budget_minor=raw.get("budget_minor"),
            budget_kind=raw.get("budget_kind"),
            currency=raw.get("currency"),
            notes=raw.get("notes"),
            audience=raw.get("audience"),
            days=raw.get("days"),
        )


@dataclass(frozen=True)
class PlanningInput:
    """Everything the planner may read, assembled by the worker from tenant data (FR-025)."""

    today: date
    region: Region
    campaign_name: str
    objective: Objective
    product_name: str
    product_description: str | None
    presentation_mode: str
    brand: Mapping[str, Any]
    references: tuple[str, ...] = ()
    request: PlanRequest = field(default_factory=PlanRequest)
    occasion: OccasionRef | None = None
    occasion_hashtags: tuple[str, ...] = ()
    occasion_lead_days: int | None = None
    occasion_tone: str | None = None
    feedback: str | None = None
    previous: Brief | None = None


def default_currency(region: Region, requested: str | None) -> str:
    if requested and re.fullmatch(r"[A-Z]{3}", requested):
        return requested
    return REGION_CURRENCY[region]
