"""When occasion emails go out, what they cover and what they say (D56, FR-038)."""

from collections.abc import Collection
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest

from adaura.adapters.email.layout import Footer, render_html, render_text
from adaura.domain.email_content import EmailContent
from adaura.domain.planning.occasion_emails import (
    MAX_LEAD_DAYS,
    MAX_SHOWN,
    MIN_DAYS_LEFT,
    compose,
    due_on,
    email_window,
    is_morning,
    occasion_key,
    occasions_to_email,
)
from adaura.domain.planning.occasions import CustomOccasion, Occurrence, Region, expand
from tests.fixtures.occasion_catalog import real_catalog

WEB = "https://app.example"
FOOTER = Footer(f"{WEB}/unsubscribe?token=abc", f"{WEB}/notifications", "1 Test Street, Lahore")


def custom(name: str, on: date, lead: int = 14, until: date | None = None) -> CustomOccasion:
    return CustomOccasion(uuid4(), name, on, until, None, (), lead, None)


def calendar(today: date, region: Region = Region.PK,
             customs: Collection[CustomOccasion] = (), catalog: bool = True) -> list[Occurrence]:
    return expand(real_catalog() if catalog else [], customs, [], region, email_window(today),
                  today)


def run_days(first: date, last: date, region: Region,
             customs: Collection[CustomOccasion] = ()) -> list[tuple[date, list[Occurrence]]]:
    """Every email one business gets when the check runs every morning."""
    emails: list[tuple[date, list[Occurrence]]] = []
    handled: set[tuple[str, str]] = set()
    today = first
    while today <= last:
        found = occasions_to_email(calendar(today, region, customs), handled, today,
                                   emails[-1][0] if emails else None)
        if found:
            handled |= {occasion_key(o) for o in found}
            emails.append((today, found))
        today += timedelta(days=1)
    return emails


def test_the_catalog_used_here_is_the_real_one() -> None:
    assert len(real_catalog()) == 18


@pytest.mark.parametrize("region", list(Region))
def test_three_years_of_emails_are_few_spaced_and_never_late(region: Region) -> None:
    emails = run_days(date(2026, 1, 1), date(2028, 12, 31), region)
    # The first email may catch up on what was already due when the business joined.
    settled = emails[1:]
    assert all(due_on(o) >= day for day, found in settled for o in found)
    gaps = [(b - a).days for (a, _), (b, _) in zip(emails, emails[1:], strict=False)]
    assert min(gaps) >= 14
    for year in (2026, 2027, 2028):
        assert sum(day.year == year for day, _ in emails) <= 11
    told = [occasion_key(o) for _, found in emails for o in found]
    assert len(told) == len(set(told))
    # Nothing is forgotten: every occurrence that fell due was in exactly one email.
    expected = {occasion_key(o) for o in expand(
        real_catalog(), [], [], region, (date(2026, 1, 10), date(2028, 12, 31)),
        date(2026, 1, 1)) if o.days_remaining >= 14}
    assert expected <= set(told)


def test_eid_is_emailed_when_its_campaign_should_start() -> None:
    [(day, eid)] = [(day, o) for day, found in run_days(date(2026, 12, 1), date(2027, 3, 31),
                                                        Region.PK)
                    for o in found if o.key == "eid_ul_fitr"]
    assert (eid.date - day).days >= 28


def test_nothing_goes_out_until_something_is_due() -> None:
    launch = custom("Launch", date(2027, 6, 30), lead=20)
    on = date(2027, 6, 9)
    assert occasions_to_email(calendar(on, customs=[launch], catalog=False), (), on, None) == []
    on += timedelta(days=1)
    [found] = occasions_to_email(calendar(on, customs=[launch], catalog=False), (), on, None)
    assert found.name == "Launch"


def test_the_longest_lead_time_is_inside_the_window() -> None:
    today = date(2027, 6, 1)
    far = custom("Far", today + timedelta(days=MAX_LEAD_DAYS), lead=MAX_LEAD_DAYS)
    assert occasions_to_email(calendar(today, customs=[far], catalog=False), (), today, None)


@pytest.mark.parametrize(("days_left", "sent"), [(MIN_DAYS_LEFT, True), (MIN_DAYS_LEFT - 1, False),
                                                 (0, False)])
def test_an_occasion_too_close_to_plan_for_is_not_emailed(days_left: int, sent: bool) -> None:
    today = date(2027, 6, 1)
    near = custom("Near", today + timedelta(days=days_left))
    found = occasions_to_email(calendar(today, customs=[near], catalog=False), (), today, None)
    assert bool(found) is sent


def test_what_is_already_planned_or_emailed_is_left_out() -> None:
    today = date(2027, 6, 1)
    both = [custom("One", date(2027, 6, 12)), custom("Two", date(2027, 6, 14))]
    shown = calendar(today, customs=both, catalog=False)
    left = occasions_to_email(shown, {occasion_key(shown[0])}, today, None)
    assert [o.name for o in left] == ["Two"]
    assert occasions_to_email(shown, {occasion_key(o) for o in shown}, today, None) == []


def test_a_second_email_waits_a_week_and_then_covers_what_was_held() -> None:
    today = date(2027, 6, 10)
    held = calendar(today, customs=[custom("Held", date(2027, 6, 24))], catalog=False)
    assert occasions_to_email(held, (), today, today - timedelta(days=6)) == []
    assert occasions_to_email(held, (), today, today - timedelta(days=7)) == held


def test_emails_go_out_in_the_local_morning_only() -> None:
    hours = {hour for hour in range(24)
             if is_morning(datetime(2027, 1, 1, hour, 30, tzinfo=UTC), "Asia/Karachi")}
    assert hours == {4, 5, 6}  # 09:30, 10:30 and 11:30 in Karachi


# Words -------------------------------------------------------------------------------------

def written(today: date, customs: Collection[CustomOccasion] = (), business: str = "Zari & Co",
            catalog: bool = False) -> EmailContent:
    found = occasions_to_email(calendar(today, customs=customs, catalog=catalog), (), today, None)
    return compose(found, today, business, lambda page: WEB + page)


def test_the_words_are_plain_and_honest_about_estimated_dates() -> None:
    content = written(date(2027, 2, 8), catalog=True)
    assert content.subject == "Eid-ul-Fitr and 2 more occasions are coming up"
    eid = next(item for item in content.items if item.title == "Eid-ul-Fitr")
    assert eid.details == ("Expected around Wednesday 10 March, in 30 days",
                           "Start your campaign by Wednesday 10 February")
    lawn = next(item for item in content.items if item.title == "Summer lawn season")
    assert lawn.details == ("Starts on Monday 1 March, in 21 days", "Start your campaign today")
    words = render_text(content, FOOTER).lower()
    assert not any(word in words for word in ("job", "task", "not completed", "none"))


def test_one_and_two_occasions_are_named_in_the_subject() -> None:
    one, two = custom("Shop birthday", date(2027, 6, 14)), custom("Sale", date(2027, 6, 15))
    assert written(date(2027, 6, 1), [one]).subject == "Shop birthday is 13 days away"
    assert written(date(2027, 6, 1), [one, two]).subject == "Shop birthday and Sale are coming up"


def test_a_long_list_is_cut_and_says_how_many_are_left() -> None:
    many = [custom(f"Day {n}", date(2027, 6, 5) + timedelta(days=n)) for n in range(7)]
    content = written(date(2027, 6, 1), many)
    assert len(content.items) == MAX_SHOWN
    assert content.more is not None and content.more.label == "See 3 more in your calendar"


def test_what_a_business_writes_cannot_change_the_email() -> None:
    bad = custom('Sale\r\nBcc: x@y.z <img src=x onerror="a()">', date(2027, 6, 14))
    content = written(date(2027, 6, 1), [bad], business="<b>Noor</b>\nInc")
    assert len(content.subject.splitlines()) == 1
    page = render_html(content, FOOTER)
    assert "<img" not in page and "<b>" not in page and "&lt;img src=x" in page


def test_both_versions_carry_every_link_and_the_footer() -> None:
    content = written(date(2027, 2, 8), catalog=True)
    page, text = render_html(content, FOOTER), render_text(content, FOOTER)
    links = [item.action.url for item in content.items] + [
        f"{WEB}/occasions", FOOTER.unsubscribe_url, FOOTER.settings_url]
    for link in links:
        assert link in text and link.replace("&", "&amp;") in page
    for words in (content.heading, "1 Test Street, Lahore", "Zari & Co"):
        assert words in text and words.replace("&", "&amp;") in page
    # Gmail cuts an email off, footer included, at 102 KB.
    assert len(page.encode()) < 60_000 and "<img" not in page


def test_the_address_line_is_left_out_when_there_is_none() -> None:
    text = render_text(written(date(2027, 2, 8), catalog=True), Footer("u", "s"))
    assert text.endswith("Email settings: s\n")
