"""Fourteen-day occasion alerts (FR-038).

An occurrence is due when it starts between today and 14 days from today, counted on the
business's local date: 14 days out is included, 15 is excluded. Past and ongoing occurrences
are not alerted. The database keeps one alert per occurrence, so a repeated scan sends nothing
new.
"""

from dataclasses import dataclass
from datetime import date, timedelta

from adaura.domain.planning.occasions import Occurrence

ALERT_DAYS = 14
KIND = "upcoming_14d"


@dataclass(frozen=True)
class Notice:
    title: str
    body: str
    link: str


def alert_window(today: date) -> tuple[date, date]:
    return today, today + timedelta(days=ALERT_DAYS)


def due(occurrences: list[Occurrence]) -> list[Occurrence]:
    return [o for o in occurrences
            if o.status in ("upcoming", "today") and 0 <= o.days_remaining <= ALERT_DAYS]


def notice(occurrence: Occurrence) -> Notice:
    days = occurrence.days_remaining
    when = "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"
    label = {
        "estimate": "Estimated date",
        "override": "Your planning date",
    }.get(occurrence.source, "Date")
    body = f"{label}: {occurrence.date.strftime('%d %B %Y').lstrip('0')}."
    if occurrence.timing is not None and days > 0:
        body += f" Suggested start: {occurrence.timing.suggested_start.isoformat()}."
    return Notice(f"{occurrence.name} is {when}", body,
                  f"/occasions?occasion={occurrence.occasion_id}"
                  f"&occurrence={occurrence.occurrence}")
