"""Tabular Islamic calendar, ``islamic-civil`` with the Friday civil epoch (D6).

This is ICU's ``IslamicCalendar.CalculationType.ISLAMIC_CIVIL``: 30-year cycles with leap
years 2, 5, 7, 10, 13, 16, 18, 21, 24, 26 and 29, months alternating 30 and 29 days, and day
1 of year 1 on Friday 16 July 622 (Julian). Dates are planning estimates; the sighted date in
a region can differ by a day or two, which a business override covers (FR-034).

Fixture: 1 Shawwal 1447 AH is 20 March 2026.
"""

from dataclasses import dataclass
from datetime import date

METHOD = "islamic-civil"
METHOD_VERSION = 1
# 16 July 622 Julian is 19 July 622 in the proleptic Gregorian calendar Python uses.
_EPOCH = date(622, 7, 19).toordinal()
MIN_YEAR, MAX_YEAR = 1, 9666


class LunarDateError(ValueError):
    """A Hijri date outside the calendar, such as day 30 of a 29-day month."""


@dataclass(frozen=True, order=True)
class HijriDate:
    year: int
    month: int
    day: int


def is_leap(year: int) -> bool:
    return (14 + 11 * year) % 30 < 11


def month_length(year: int, month: int) -> int:
    if month == 12 and is_leap(year):
        return 30
    return 30 if month % 2 == 1 else 29


def _year_start(year: int) -> int:
    return _EPOCH + (year - 1) * 354 + (3 + 11 * year) // 30


def _month_offset(month: int) -> int:
    # ceil(29.5 * (month - 1)) without floating point.
    return (59 * (month - 1) + 1) // 2


def to_gregorian(hijri: HijriDate) -> date:
    if not MIN_YEAR <= hijri.year <= MAX_YEAR or not 1 <= hijri.month <= 12:
        raise LunarDateError(f"{hijri} is outside the calendar")
    if not 1 <= hijri.day <= month_length(hijri.year, hijri.month):
        raise LunarDateError(f"{hijri} is outside the calendar")
    return date.fromordinal(_year_start(hijri.year) + _month_offset(hijri.month) + hijri.day - 1)


def from_gregorian(day: date) -> HijriDate:
    ordinal = day.toordinal()
    if ordinal < _EPOCH:
        raise LunarDateError(f"{day} is before the Islamic epoch")
    year = (30 * (ordinal - _EPOCH) + 10646) // 10631
    while _year_start(year + 1) <= ordinal:
        year += 1
    while _year_start(year) > ordinal:
        year -= 1
    days_into_year = ordinal - _year_start(year)
    month = 12
    while month > 1 and _month_offset(month) > days_into_year:
        month -= 1
    return HijriDate(year, month, days_into_year - _month_offset(month) + 1)
