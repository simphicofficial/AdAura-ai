"""Which occasions an email covers, when it goes out and what it says (D56). Pure.

An occasion's email is due on the suggested start of its campaign, and never later than 14 days
before it: Eid-ul-Fitr needs 28 days, so 14 would already be late. When one is due, the email
also covers everything that falls due within two weeks, so people get few emails and none of
them is late. ``MIN_GAP`` is only a safety net for occasions a business adds itself: a held
occasion joins the next email.

This is separate from the in-app alert (``alerts.py``), which stays at 14 days (FR-038).
"""

from collections.abc import Callable, Collection, Iterable
from datetime import date, datetime, timedelta

from adaura.domain.email_content import Action, DateItem, EmailContent
from adaura.domain.planning.alerts import ALERT_DAYS
from adaura.domain.planning.occasions import Occurrence, check_timezone

GROUP_DAYS = 13  # today and the 13 days after it
MIN_GAP = timedelta(days=7)
# A plan starts tomorrow at the earliest and still has to be made and approved.
MIN_DAYS_LEFT = 3
MAX_LEAD_DAYS = 60  # the database's limit on ``lead_days``
MORNING = range(9, 12)  # local hours in which emails may go out
MAX_SHOWN = 4


def is_morning(now: datetime, timezone: str) -> bool:
    return now.astimezone(check_timezone(timezone)).hour in MORNING


def email_window(today: date) -> tuple[date, date]:
    """Every date an email written today could need."""
    return today, today + timedelta(days=MAX_LEAD_DAYS + GROUP_DAYS)


def due_on(occurrence: Occurrence) -> date:
    return occurrence.date - timedelta(days=max(ALERT_DAYS, occurrence.lead_days))


def occasions_to_email(occurrences: Iterable[Occurrence], handled: Collection[tuple[str, str]],
                       today: date, last_email: date | None) -> list[Occurrence]:
    """What today's email covers, earliest first; empty when none goes out today. ``handled``
    holds ``occasion_key`` of everything already emailed or already planned for."""
    if last_email is not None and today - last_email < MIN_GAP:
        return []
    until = today + timedelta(days=GROUP_DAYS)
    found = [o for o in occurrences
             if o.days_remaining >= MIN_DAYS_LEFT and due_on(o) <= until
             and occasion_key(o) not in handled]
    return found if any(due_on(o) <= today for o in found) else []


def occasion_key(occurrence: Occurrence) -> tuple[str, str]:
    return str(occurrence.occasion_id), occurrence.occurrence


def long_date(day: date) -> str:
    return f"{day:%A} {day.day} {day:%B}"


def _name(occurrence: Occurrence) -> str:
    return " ".join(occurrence.name.split())


def _details(occurrence: Occurrence, today: date) -> tuple[str, str]:
    day = long_date(occurrence.date)
    when = (f"Expected around {day}" if occurrence.source == "estimate"
            else f"Starts on {day}" if occurrence.end_date is not None else day)
    start = occurrence.timing.suggested_start if occurrence.timing else today
    advice = "today" if start <= today else f"by {long_date(start)}"
    return f"{when}, in {occurrence.days_remaining} days", f"Start your campaign {advice}"


def compose(occurrences: list[Occurrence], today: date, business: str,
            link: Callable[[str], str]) -> EmailContent:
    """The email for one business. ``occurrences`` is what ``occasions_to_email`` returned;
    ``link`` turns a page of the web app into a full address."""
    # The occasion that needs the most preparation leads the subject; the list is by date.
    names = [_name(o) for o in sorted(occurrences, key=lambda o: -o.lead_days)]
    if len(names) == 1:
        subject = f"{names[0]} is {occurrences[0].days_remaining} days away"
        intro = "Now is a good time to plan your campaign, so your ads are ready before the day."
    else:
        subject = (f"{names[0]} and {names[1]} are coming up" if len(names) == 2
                   else f"{names[0]} and {len(names) - 1} more occasions are coming up")
        intro = "Now is a good time to plan your campaigns, so your ads are ready before each day."
    shown = occurrences[:MAX_SHOWN]
    hidden = len(occurrences) - len(shown)
    return EmailContent(
        subject=subject,
        preview=". ".join(f"{_name(o)}: {long_date(o.date)}" for o in shown) + ".",
        eyebrow=" ".join(business.split()),
        heading=subject,
        intro=intro,
        items=tuple(DateItem(o.date, _name(o), _details(o, today),
                             Action("Plan this campaign", link(_page(o)))) for o in shown),
        more=Action(f"See {hidden} more in your calendar" if hidden
                    else "See all occasions", link("/occasions")),
        reason=f"You get this email because you plan campaigns for {' '.join(business.split())}"
               " on AdAura.",
    )


def _page(occurrence: Occurrence) -> str:
    return f"/occasions?occasion={occurrence.occasion_id}&occurrence={occurrence.occurrence}"
