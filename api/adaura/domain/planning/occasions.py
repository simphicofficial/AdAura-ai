"""Occasion calendar (FR-033–036, D6, D27, D28).

The shared catalog stores date rules. ``expand`` turns them, a business's custom occasions and
its overrides into dated occurrences for a window, counted from the business's local date.

Sources of a displayed date:
- ``fixed``: a calendar date or a rule such as the second Sunday of May.
- ``estimate``: a tabular lunar estimate (``islamic-civil``), labeled as an estimate.
- ``maintained``: a date the catalog lists per year because it cannot be calculated here.
- ``override``: the business's own planning date; the original estimate is kept.
- ``custom``: the business's own occasion.
- ``season``: a recurring date range.
"""

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from datetime import date as Day
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from adaura.domain.planning.lunar import (
    METHOD,
    METHOD_VERSION,
    HijriDate,
    from_gregorian,
    to_gregorian,
)
from adaura.domain.planning.timing import Timing, advise

MAX_WINDOW_DAYS = 400
DEFAULT_WINDOW_DAYS = 90
MAX_OVERRIDE_SHIFT = 3
MAX_CUSTOM_SPAN = 120
MAX_HASHTAGS = 6
DEFAULT_REGION_CODE = "PK"
DEFAULT_TIMEZONE = "Asia/Karachi"
CUSTOM_TONE = "Clear and on-brand"


class Region(StrEnum):
    PK = "PK"
    IN = "IN"
    BD = "BD"


class Kind(StrEnum):
    FIXED = "fixed"
    NTH_WEEKDAY = "nth_weekday"
    LUNAR = "lunar"
    MAINTAINED = "maintained"
    SEASON = "season"


Source = Literal["fixed", "estimate", "maintained", "override", "custom", "season"]
Status = Literal["upcoming", "today", "ongoing", "past"]
ADJUSTABLE = frozenset({Kind.LUNAR, Kind.MAINTAINED})


class OccasionRefused(Exception):
    """A refusal the API maps to a status code. ``code`` is stable; ``fields`` name inputs."""

    def __init__(self, code: str, fields: tuple[str, ...] = ()) -> None:
        super().__init__(code)
        self.code = code
        self.fields = fields


class CatalogError(ValueError):
    """A catalog rule that does not parse. Raised for migration data, never for user input."""


# Rules ---------------------------------------------------------------------------------------

@dataclass(frozen=True)
class MonthDay:
    month: int
    day: int

    def on(self, year: int) -> date | None:
        try:
            return date(year, self.month, self.day)
        except ValueError:  # 29 February outside a leap year
            return None


@dataclass(frozen=True)
class FixedRule:
    at: MonthDay


@dataclass(frozen=True)
class NthWeekdayRule:
    month: int
    weekday: int  # 0 = Monday
    n: int
    offset_days: int

    def on(self, year: int) -> date:
        first = date(year, self.month, 1)
        shift = (self.weekday - first.weekday()) % 7
        return first + timedelta(days=shift + 7 * (self.n - 1) + self.offset_days)


@dataclass(frozen=True)
class LunarRule:
    month: int
    day: int
    offset_days: int

    def on(self, hijri_year: int) -> date:
        return to_gregorian(HijriDate(hijri_year, self.month, self.day)) + timedelta(
            days=self.offset_days)


@dataclass(frozen=True)
class MaintainedRule:
    dates: Mapping[int, date]


@dataclass(frozen=True)
class SeasonRule:
    start: MonthDay
    end: MonthDay

    def span(self, year: int) -> tuple[date, date] | None:
        first = self.start.on(year)
        end_year = year + 1 if (self.end.month, self.end.day) < (self.start.month,
                                                                   self.start.day) else year
        last = self.end.on(end_year)
        return (first, last) if first and last else None


Rule = FixedRule | NthWeekdayRule | LunarRule | MaintainedRule | SeasonRule


def _int(rule: Mapping[str, Any], name: str, low: int, high: int) -> int:
    value = rule.get(name)
    if not isinstance(value, int) or isinstance(value, bool) or not low <= value <= high:
        raise CatalogError(f"{name} must be an integer from {low} to {high}")
    return value


def _month_day(rule: Any) -> MonthDay:
    if not isinstance(rule, Mapping):
        raise CatalogError("expected a month and day")
    at = MonthDay(_int(rule, "month", 1, 12), _int(rule, "day", 1, 31))
    if at.on(2028) is None:  # a leap year accepts every real month-day
        raise CatalogError("not a calendar day")
    return at


def parse_rule(kind: Kind, rule: Mapping[str, Any]) -> Rule:
    if kind is Kind.FIXED:
        return FixedRule(_month_day(rule))
    if kind is Kind.NTH_WEEKDAY:
        return NthWeekdayRule(_int(rule, "month", 1, 12), _int(rule, "weekday", 0, 6),
                              _int(rule, "n", 1, 4), _int(rule, "offset_days", -7, 7))
    if kind is Kind.LUNAR:
        # Day 30 does not exist in every month, so rules stop at 29.
        return LunarRule(_int(rule, "month", 1, 12), _int(rule, "day", 1, 29),
                         _int(rule, "offset_days", -7, 7))
    if kind is Kind.MAINTAINED:
        raw = rule.get("dates")
        if not isinstance(raw, Mapping) or not raw:
            raise CatalogError("maintained rules list dates by year")
        dates: dict[int, date] = {}
        for year, text in raw.items():
            try:
                day = date.fromisoformat(text)
            except (TypeError, ValueError) as error:
                raise CatalogError(f"bad date {text!r}") from error
            if str(day.year) != year:
                raise CatalogError(f"{text} is not in {year}")
            dates[day.year] = day
        return MaintainedRule(dates)
    return SeasonRule(_month_day(rule.get("start")), _month_day(rule.get("end")))


# Records -------------------------------------------------------------------------------------

@dataclass(frozen=True)
class CatalogOccasion:
    id: UUID
    key: str
    name: str
    kind: Kind
    regions: frozenset[Region]
    rule: Rule
    hashtags: tuple[str, ...]
    lead_days: int
    tone: str


@dataclass(frozen=True)
class CustomOccasion:
    id: UUID
    name: str
    starts_on: date
    ends_on: date | None
    region: Region | None
    hashtags: tuple[str, ...]
    lead_days: int
    note: str | None


@dataclass(frozen=True)
class Override:
    occasion_id: UUID
    occurrence: str
    override_date: date
    estimated_date: date


@dataclass(frozen=True)
class Occurrence:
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
    regions: tuple[Region, ...]
    hashtags: tuple[str, ...]
    lead_days: int
    tone: str
    note: str | None
    days_remaining: int
    status: Status
    adjustable: bool
    timing: Timing | None


@dataclass(frozen=True)
class Settings:
    region: Region
    timezone: str
    revision: int  # 0 = defaults, never saved

    @property
    def saved(self) -> bool:
        return self.revision > 0


DEFAULT_SETTINGS = Settings(Region(DEFAULT_REGION_CODE), DEFAULT_TIMEZONE, 0)


# Dates and windows ---------------------------------------------------------------------------

def check_timezone(name: str) -> ZoneInfo:
    if not re.fullmatch(r"[A-Za-z0-9_+/-]{1,64}", name) or ".." in name:
        raise OccasionRefused("invalid_timezone", ("timezone",))
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as error:
        raise OccasionRefused("invalid_timezone", ("timezone",)) from error


def local_today(now: datetime, timezone: str) -> date:
    """The business's calendar date (FR-036). ``now`` must be timezone-aware."""
    if now.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    return now.astimezone(check_timezone(timezone)).date()


def check_window(start: date, end: date) -> None:
    if end < start:
        raise OccasionRefused("invalid_window", ("to",))
    if (end - start).days > MAX_WINDOW_DAYS:
        raise OccasionRefused("invalid_window", ("to",))


def default_window(today: date) -> tuple[date, date]:
    return today, today + timedelta(days=DEFAULT_WINDOW_DAYS)


# Hashtags (groundwork for FR-039) ------------------------------------------------------------

_TAG = re.compile(r"\w{1,40}")


def normalize_hashtag(text: str) -> str:
    body = text.strip().removeprefix("#")
    if not _TAG.fullmatch(body):
        raise OccasionRefused("invalid_value", ("hashtags",))
    return f"#{body}"


def suggest_hashtags(occasion_tags: Iterable[str], brand_name: str | None) -> tuple[str, ...]:
    """Occasion tags first, then one brand tag. Case-insensitive duplicates are dropped."""
    tags = list(occasion_tags)
    brand = re.sub(r"\W", "", brand_name or "")
    if len(brand) >= 2:
        tags.append(f"#{brand[:40]}")
    seen: set[str] = set()
    result: list[str] = []
    for tag in tags:
        if tag.lower() not in seen:
            seen.add(tag.lower())
            result.append(tag)
    return tuple(result[:MAX_HASHTAGS])


# Custom occasions and overrides --------------------------------------------------------------

@dataclass(frozen=True)
class CustomInput:
    name: str
    starts_on: date
    ends_on: date | None
    region: Region | None
    hashtags: tuple[str, ...]
    lead_days: int
    note: str | None


def normalize_custom(raw: CustomInput) -> CustomInput:
    name = raw.name.strip()
    if not name:
        raise OccasionRefused("required", ("name",))
    ends_on = raw.ends_on if raw.ends_on != raw.starts_on else None
    if ends_on is not None and (ends_on < raw.starts_on
                                or (ends_on - raw.starts_on).days > MAX_CUSTOM_SPAN):
        raise OccasionRefused("invalid_value", ("ends_on",))
    tags = tuple(dict.fromkeys(normalize_hashtag(t) for t in raw.hashtags))
    if len(tags) > 5:
        raise OccasionRefused("invalid_value", ("hashtags",))
    note = (raw.note or "").strip() or None
    return CustomInput(name, raw.starts_on, ends_on, raw.region, tags, raw.lead_days, note)


def estimate_for(occasion: CatalogOccasion, occurrence: str) -> date | None:
    """The calculated or listed date of one occurrence, or None if it has none."""
    if not re.fullmatch(r"[0-9]{4}", occurrence):
        return None
    year = int(occurrence)
    rule = occasion.rule
    if isinstance(rule, LunarRule):
        return rule.on(year)
    if isinstance(rule, MaintainedRule):
        return rule.dates.get(year)
    return None


def plan_override(occasion: CatalogOccasion, occurrence: str, new_date: date) -> Override:
    """A business's planning date for a lunar or maintained occurrence (FR-034)."""
    if occasion.kind not in ADJUSTABLE:
        raise OccasionRefused("not_adjustable")
    estimate = estimate_for(occasion, occurrence)
    if estimate is None:
        raise OccasionRefused("unknown_occurrence", ("occurrence",))
    if abs((new_date - estimate).days) > MAX_OVERRIDE_SHIFT:
        raise OccasionRefused("override_out_of_range", ("date",))
    return Override(occasion.id, occurrence, new_date, estimate)


# Expansion -----------------------------------------------------------------------------------

def _status(start: date, end: date | None, today: date) -> tuple[Status, int]:
    if end is not None and start <= today <= end:
        return "ongoing", 0
    days = (start - today).days
    if days > 0:
        return "upcoming", days
    if days == 0:
        return "today", 0
    return "past", days


def _overlaps(start: date, end: date | None, window: tuple[date, date]) -> bool:
    return start <= window[1] and (end or start) >= window[0]


def _catalog_dates(occasion: CatalogOccasion, window: tuple[date, date]
                   ) -> Iterable[tuple[str, date, date | None]]:
    rule = occasion.rule
    years = range(window[0].year - 1, window[1].year + 1)
    if isinstance(rule, FixedRule):
        for year in years:
            if (day := rule.at.on(year)) is not None:
                yield str(year), day, None
    elif isinstance(rule, NthWeekdayRule):
        for year in years:
            yield str(year), rule.on(year), None
    elif isinstance(rule, MaintainedRule):
        for year, day in rule.dates.items():
            yield str(year), day, None
    elif isinstance(rule, SeasonRule):
        for year in years:
            if (span := rule.span(year)) is not None:
                yield str(year), span[0], span[1]
    else:
        first = from_gregorian(window[0] - timedelta(days=40)).year
        last = from_gregorian(window[1] + timedelta(days=40)).year
        for hijri_year in range(first, last + 1):
            yield str(hijri_year), rule.on(hijri_year), None


def expand(
    catalog: Iterable[CatalogOccasion],
    customs: Iterable[CustomOccasion],
    overrides: Iterable[Override],
    region: Region,
    window: tuple[date, date],
    today: date,
    brand_name: str | None = None,
) -> list[Occurrence]:
    """Every occurrence in the window for this region, earliest first (FR-033–036)."""
    by_key = {(o.occasion_id, o.occurrence): o for o in overrides}
    found: list[Occurrence] = []

    def add(**fields: Any) -> None:
        status, days = _status(fields["date"], fields["end_date"], today)
        found.append(Occurrence(
            **fields, days_remaining=days, status=status,
            timing=advise(fields["date"], fields["end_date"], today, fields["lead_days"],
                          fields["tone"]),
        ))

    for occasion in catalog:
        if region not in occasion.regions:
            continue
        for occurrence, estimate, end in _catalog_dates(occasion, window):
            override = by_key.get((occasion.id, occurrence))
            shown = override.override_date if override else estimate
            if not _overlaps(shown, end, window):
                continue
            source: Source = (
                "override" if override else
                "estimate" if occasion.kind is Kind.LUNAR else
                "maintained" if occasion.kind is Kind.MAINTAINED else
                "season" if occasion.kind is Kind.SEASON else "fixed"
            )
            adjustable = occasion.kind in ADJUSTABLE
            add(occasion_id=occasion.id, custom=False, key=occasion.key, name=occasion.name,
                kind=occasion.kind.value, source=source, occurrence=occurrence, date=shown,
                end_date=end, estimated_date=estimate if adjustable else None,
                method=f"{METHOD} v{METHOD_VERSION}" if occasion.kind is Kind.LUNAR else None,
                regions=tuple(sorted(occasion.regions)),
                hashtags=suggest_hashtags(occasion.hashtags, brand_name),
                lead_days=occasion.lead_days, tone=occasion.tone, note=None,
                adjustable=adjustable)

    for custom in customs:
        if custom.region is not None and custom.region is not region:
            continue
        if not _overlaps(custom.starts_on, custom.ends_on, window):
            continue
        add(occasion_id=custom.id, custom=True, key=None, name=custom.name, kind="custom",
            source="custom", occurrence=str(custom.starts_on.year), date=custom.starts_on,
            end_date=custom.ends_on, estimated_date=None, method=None,
            regions=(custom.region,) if custom.region else tuple(Region),
            hashtags=suggest_hashtags(custom.hashtags, brand_name),
            lead_days=custom.lead_days, tone=CUSTOM_TONE, note=custom.note, adjustable=False)

    return sorted(found, key=lambda o: (o.date, o.name, str(o.occasion_id)))

