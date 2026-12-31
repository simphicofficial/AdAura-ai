"""Occasion calendar (FR-033–038) and business region and timezone (D28).

- ``GET /v1/business``: the business's region, timezone and local date.
- ``PATCH /v1/business``: Owner changes the region or timezone with ``expected_revision``
  (0 while the defaults are in use).
- ``GET /v1/occasions``: dated occurrences for a window of up to 400 days, in the business's
  region unless ``region`` is given, with days remaining, timing advice and hashtags.
- ``POST /v1/occasions``: Owner or Editor adds a custom occasion. Send ``Idempotency-Key``.
- ``DELETE /v1/occasions/{occasion_id}``: removes a custom occasion.
- ``PUT`` / ``DELETE /v1/occasions/{occasion_id}/override``: a business's own planning date for
  one lunar or maintained occurrence; the estimate is kept (FR-034).

A catalog occasion cannot be deleted, and another business's custom occasion answers 404.
"""

from datetime import UTC, datetime
from datetime import date as Day
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from adaura.adapters.brand import BrandStore
from adaura.adapters.occasions import OccasionStore
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import (
    EDITORS,
    OWNERS,
    READS,
    WRITES,
    WritableMember,
    run_idempotent,
)
from adaura.api.errors import ApiError
from adaura.domain.planning.occasions import (
    CustomInput,
    OccasionRefused,
    Occurrence,
    Region,
    Settings,
    Source,
    Status,
    check_timezone,
    check_window,
    default_window,
    expand,
    local_today,
    normalize_custom,
    plan_override,
)

router = APIRouter(prefix="/v1", tags=["occasions"])

CurrentMember = Annotated[Member, Depends(current_member)]
OCCURRENCE = r"^[0-9]{4}$"


def utc_now() -> datetime:
    """The clock for "today". Tests replace it."""
    return datetime.now(UTC)


class BusinessSettingsOut(BaseModel):
    region: Region
    timezone: str
    revision: int
    saved: bool
    local_date: Day


class BusinessSettingsEdit(BaseModel):
    region: Region | None = None
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    expected_revision: int = Field(ge=0)


class PhaseOut(BaseModel):
    on: Day
    label: str
    focus: str


class TimingOut(BaseModel):
    suggested_start: Day
    ads_per_week: int
    tone: str
    compressed: bool
    phases: list[PhaseOut]


class OccurrenceOut(BaseModel):
    occasion_id: UUID
    custom: bool
    key: str | None
    name: str
    kind: str
    source: Source
    occurrence: str
    date: Day
    end_date: Day | None
    estimated_date: Day | None
    method: str | None
    regions: list[Region]
    hashtags: list[str]
    lead_days: int
    tone: str
    note: str | None
    days_remaining: int
    status: Status
    adjustable: bool
    timing: TimingOut | None


class OccasionPage(BaseModel):
    region: Region
    timezone: str
    today: Day
    window_start: Day
    window_end: Day
    occasions: list[OccurrenceOut]


class OccasionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    starts_on: Day
    ends_on: Day | None = None
    region: Region | None = None
    hashtags: list[Annotated[str, Field(min_length=1, max_length=41)]] = Field(
        default_factory=list, max_length=5)
    lead_days: int = Field(default=14, ge=1, le=60)
    note: str | None = Field(default=None, max_length=500)


class OverrideIn(BaseModel):
    occurrence: str = Field(pattern=OCCURRENCE)
    date: Day


class OverrideOut(BaseModel):
    occasion_id: UUID
    occurrence: str
    date: Day
    estimated_date: Day


_REFUSALS: dict[str, tuple[int, str]] = {
    "stale_revision": (409, "The settings changed since you loaded them. Reload and try again."),
    "invalid_timezone": (422, "Choose a timezone from the list, such as Asia/Karachi."),
    "invalid_window": (422, "Choose an end date on or after the start, at most 400 days later."),
    "required": (422, "These fields cannot be empty."),
    "invalid_value": (422, "These fields have a value that is not allowed."),
    "not_adjustable": (409, "Only estimated or listed dates can be adjusted."),
    "unknown_occurrence": (422, "This occasion has no date for that year."),
    "override_out_of_range": (422, "A planning date can move at most 3 days from the estimate."),
    "too_many_occasions": (409, "This business has reached 200 custom occasions."),
}
_FIELD_MESSAGES = {
    "invalid_timezone": "Unknown timezone.",
    "invalid_window": "The window is not valid.",
    "required": "This field is required.",
    "invalid_value": "This value is not allowed.",
    "unknown_occurrence": "No date for this occurrence.",
    "override_out_of_range": "At most 3 days from the estimate.",
}


def _refused(refusal: OccasionRefused, extra: dict[str, object] | None = None) -> ApiError:
    status, message = _REFUSALS[refusal.code]
    details: dict[str, object] = dict(extra or {})
    if refusal.fields and refusal.code in _FIELD_MESSAGES:
        details["field_errors"] = {f: _FIELD_MESSAGES[refusal.code] for f in refusal.fields}
    return ApiError(status, refusal.code, message, extra=details)


def _store(request: Request) -> OccasionStore:
    store: OccasionStore | None = getattr(request.app.state, "occasions", None)
    if store is None:
        raise ApiError(503, "occasions_unavailable", "Occasions are not available right now.")
    return store


async def _brand_name(request: Request, member: Member) -> str | None:
    brand: BrandStore | None = getattr(request.app.state, "brand", None)
    if brand is None:
        return None
    return (await brand.get(member)).fields.brand_name


def _settings_out(settings: Settings) -> BusinessSettingsOut:
    return BusinessSettingsOut(region=settings.region, timezone=settings.timezone,
                               revision=settings.revision, saved=settings.saved,
                               local_date=local_today(utc_now(), settings.timezone))


def _occurrence_out(o: Occurrence) -> OccurrenceOut:
    timing = None
    if o.timing is not None:
        timing = TimingOut(suggested_start=o.timing.suggested_start,
                           ads_per_week=o.timing.ads_per_week, tone=o.timing.tone,
                           compressed=o.timing.compressed,
                           phases=[PhaseOut(**vars(p)) for p in o.timing.phases])
    fields = {k: v for k, v in vars(o).items() if k != "timing"}
    return OccurrenceOut(**{**fields, "regions": list(o.regions), "hashtags": list(o.hashtags)},
                         timing=timing)


def _not_found() -> ApiError:
    return ApiError(404, "not_found", "This occasion was not found.")


@router.get("/business", response_model=BusinessSettingsOut, dependencies=READS)
async def get_business_settings(request: Request,
                                member: CurrentMember) -> BusinessSettingsOut:
    """Region and timezone used for occasions and days remaining (D28)."""
    return _settings_out(await _store(request).settings(member))


@router.patch("/business", response_model=BusinessSettingsOut, dependencies=WRITES + OWNERS)
async def update_business_settings(request: Request, change: BusinessSettingsEdit,
                                   member: WritableMember) -> BusinessSettingsOut:
    """Owner changes the region or timezone. Send ``expected_revision`` (0 for defaults)."""
    store = _store(request)
    current = await store.settings(member)
    try:
        if change.expected_revision != current.revision:
            raise OccasionRefused("stale_revision")
        region = change.region or current.region
        timezone = change.timezone if change.timezone is not None else current.timezone
        check_timezone(timezone)
        if (region, timezone) == (current.region, current.timezone) and current.saved:
            return _settings_out(current)
        saved = await store.save_settings(member, region, timezone, change.expected_revision)
    except OccasionRefused as refusal:
        extra: dict[str, object] = {}
        if refusal.code == "stale_revision":
            extra["current_revision"] = (await store.settings(member)).revision
        raise _refused(refusal, extra) from refusal
    return _settings_out(saved)


@router.get("/occasions", response_model=OccasionPage, dependencies=READS)
async def list_occasions(
    request: Request,
    member: CurrentMember,
    start: Annotated[Day | None, Query(alias="from")] = None,
    end: Annotated[Day | None, Query(alias="to")] = None,
    region: Region | None = None,
) -> OccasionPage:
    """Occurrences in the window, earliest first (FR-033–037)."""
    now = utc_now()

    def window(settings: Settings) -> tuple[Day, Day]:
        today = local_today(now, settings.timezone)
        default_start, default_end = default_window(today)
        chosen = (start or default_start, end or (start or today) + (default_end - default_start))
        check_window(*chosen)
        return chosen

    try:
        page = await _store(request).page(member, window)
    except OccasionRefused as refusal:
        raise _refused(refusal) from refusal
    calendar, settings = page.calendar, page.calendar.settings
    today = local_today(now, settings.timezone)
    chosen = region or settings.region
    found = expand(calendar.catalog, calendar.customs, calendar.overrides, chosen, page.window,
                   today, page.brand_name)
    return OccasionPage(region=chosen, timezone=settings.timezone, today=today,
                        window_start=page.window[0], window_end=page.window[1],
                        occasions=[_occurrence_out(o) for o in found])


@router.post("/occasions", status_code=201, response_model=OccurrenceOut,
             dependencies=WRITES + EDITORS)
async def create_occasion(request: Request, body: OccasionCreate,
                          member: WritableMember) -> JSONResponse:
    """Add a custom occasion (FR-035). Send ``Idempotency-Key``."""
    store = _store(request)

    async def handler() -> tuple[int, object]:
        try:
            custom = normalize_custom(CustomInput(
                body.name, body.starts_on, body.ends_on, body.region, tuple(body.hashtags),
                body.lead_days, body.note))
            created = await store.create_custom(member, custom)
        except OccasionRefused as refusal:
            raise _refused(refusal) from refusal
        settings = await store.settings(member)
        today = local_today(utc_now(), settings.timezone)
        shown = expand([], [created], [], created.region or settings.region,
                       (created.starts_on, created.ends_on or created.starts_on), today,
                       await _brand_name(request, member))
        return 201, _occurrence_out(shown[0])

    return await run_idempotent(request, member, "occasions.create", body, handler)


@router.delete("/occasions/{occasion_id}", status_code=204, dependencies=WRITES + EDITORS)
async def delete_occasion(request: Request, occasion_id: UUID,
                          member: WritableMember) -> Response:
    """Remove a custom occasion. Catalog occasions cannot be removed."""
    if not await _store(request).delete_custom(member, occasion_id):
        raise _not_found()
    return Response(status_code=204)


@router.put("/occasions/{occasion_id}/override", response_model=OverrideOut,
            dependencies=WRITES + EDITORS)
async def set_occasion_override(request: Request, occasion_id: UUID, body: OverrideIn,
                                member: WritableMember) -> OverrideOut:
    """Set this business's planning date for one occurrence (FR-034)."""
    store = _store(request)
    occasion = await store.catalog_occasion(member, occasion_id)
    if occasion is None:
        raise _not_found()
    try:
        planned = plan_override(occasion, body.occurrence, body.date)
    except OccasionRefused as refusal:
        raise _refused(refusal) from refusal
    saved = await store.set_override(member, planned)
    return OverrideOut(occasion_id=saved.occasion_id, occurrence=saved.occurrence,
                       date=saved.override_date, estimated_date=saved.estimated_date)


@router.delete("/occasions/{occasion_id}/override", status_code=204,
               dependencies=WRITES + EDITORS)
async def clear_occasion_override(
    request: Request, occasion_id: UUID, member: WritableMember,
    occurrence: Annotated[str, Query(pattern=OCCURRENCE)],
) -> Response:
    """Return to the estimate for one occurrence."""
    if not await _store(request).clear_override(member, occasion_id, occurrence):
        raise _not_found()
    return Response(status_code=204)

