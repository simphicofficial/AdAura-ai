import json
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.planning.alerts import ALERT_DAYS, due, notice
from adaura.domain.planning.lunar import (
    HijriDate,
    LunarDateError,
    from_gregorian,
    is_leap,
    month_length,
    to_gregorian,
)
from adaura.domain.planning.occasions import (
    CatalogError,
    CatalogOccasion,
    CustomInput,
    CustomOccasion,
    Kind,
    OccasionRefused,
    Override,
    Region,
    check_window,
    expand,
    local_today,
    normalize_custom,
    parse_rule,
    plan_override,
    suggest_hashtags,
)
from adaura.domain.planning.timing import advise

MIGRATION = next(
    (Path(__file__).resolve().parents[2] / "supabase" / "migrations").glob("*_occasions.sql")
)
SEED_ROW = re.compile(
    r"\('([a-z0-9_]+)', '((?:[^']|'')+)', '([a-z_]+)', '\{([A-Z,]+)\}',\s*'(\{.*?\})',",
    re.S,
)


def seed() -> list[CatalogOccasion]:
    body = MIGRATION.read_text(encoding="utf-8")
    rows = SEED_ROW.findall(body[body.index("insert into adaura.occasions"):])
    return [
        CatalogOccasion(uuid4(), key, name.replace("''", "'"), Kind(kind),
                        frozenset(Region(r) for r in regions.split(",")),
                        parse_rule(Kind(kind), json.loads(rule)), (f"#{key}",), 14, "Warm")
        for key, name, kind, regions, rule in rows
    ]


CATALOG = {o.key: o for o in seed()}


def test_the_seed_catalog_parses_and_covers_every_kind() -> None:
    assert len(CATALOG) == 18
    assert {o.kind for o in CATALOG.values()} == set(Kind)


def test_the_d6_fixture_converts_both_ways() -> None:
    assert to_gregorian(HijriDate(1447, 10, 1)) == date(2026, 3, 20)
    assert from_gregorian(date(2026, 3, 20)) == HijriDate(1447, 10, 1)


def test_leap_years_follow_the_civil_cycle() -> None:
    assert [y for y in range(1, 31) if is_leap(y)] == [2, 5, 7, 10, 13, 16, 18, 21, 24, 26, 29]
    for year in (1446, 1447, 1448):
        length = sum(month_length(year, m) for m in range(1, 13))
        assert (to_gregorian(HijriDate(year + 1, 1, 1))
                - to_gregorian(HijriDate(year, 1, 1))).days == length


@given(st.dates(min_value=date(1900, 1, 1), max_value=date(2200, 12, 31)))
def test_every_day_converts_there_and_back(day: date) -> None:
    assert to_gregorian(from_gregorian(day)) == day


@given(st.integers(1400, 1500), st.integers(1, 12), st.integers(1, 29))
def test_every_hijri_date_converts_there_and_back(year: int, month: int, day: int) -> None:
    hijri = HijriDate(year, month, day)
    assert from_gregorian(to_gregorian(hijri)) == hijri


def test_impossible_lunar_dates_are_refused() -> None:
    with pytest.raises(LunarDateError):
        to_gregorian(HijriDate(1447, 2, 30))
    with pytest.raises(LunarDateError):
        to_gregorian(HijriDate(1447, 13, 1))


@pytest.mark.parametrize(("kind", "rule"), [
    (Kind.FIXED, {"month": 2, "day": 30}),
    (Kind.LUNAR, {"month": 9, "day": 30, "offset_days": 0}),
    (Kind.NTH_WEEKDAY, {"month": 5, "weekday": 7, "n": 2, "offset_days": 0}),
    (Kind.MAINTAINED, {"dates": {"2026": "2027-01-01"}}),
    (Kind.MAINTAINED, {"dates": {}}),
    (Kind.SEASON, {"start": {"month": 11, "day": 1}}),
])
def test_bad_catalog_rules_are_refused(kind: Kind, rule: dict[str, object]) -> None:
    with pytest.raises(CatalogError):
        parse_rule(kind, rule)


def occurrences_2026(region: Region = Region.PK, **kwargs: object):  # type: ignore[no-untyped-def]
    window = (date(2026, 1, 1), date(2026, 12, 31))
    return expand(CATALOG.values(), [], [], region, window, date(2026, 1, 1), **kwargs)


def test_2026_dates_by_rule() -> None:
    dates = {o.key: o.date for o in occurrences_2026()}
    assert dates["eid_ul_fitr"] == date(2026, 3, 20)
    assert dates["chand_raat"] == date(2026, 3, 19)
    assert dates["eid_ul_adha"] == date(2026, 5, 27)
    assert dates["mothers_day"] == date(2026, 5, 10)
    assert dates["black_friday"] == date(2026, 11, 27)
    assert dates["independence_day_pk"] == date(2026, 8, 14)
    assert "diwali" not in dates and "independence_day_in" not in dates


def test_regions_filter_the_catalog() -> None:
    india = {o.key for o in occurrences_2026(Region.IN)}
    assert {"diwali", "holi", "independence_day_in"} <= india
    assert "independence_day_pk" not in india and "summer_lawn_season" not in india


def test_lunar_occurrences_are_labeled_estimates_and_adjustable() -> None:
    eid = next(o for o in occurrences_2026() if o.key == "eid_ul_fitr")
    assert eid.source == "estimate" and eid.method == "islamic-civil v1"
    assert eid.occurrence == "1447" and eid.estimated_date == eid.date and eid.adjustable
    fixed = next(o for o in occurrences_2026() if o.key == "new_year")
    assert fixed.source == "fixed" and not fixed.adjustable and fixed.estimated_date is None


def test_an_override_moves_the_date_and_keeps_the_estimate() -> None:
    eid = CATALOG["eid_ul_fitr"]
    override = plan_override(eid, "1447", date(2026, 3, 21))
    assert override.estimated_date == date(2026, 3, 20)
    shown = expand([eid], [], [override], Region.PK, (date(2026, 3, 1), date(2026, 3, 31)),
                   date(2026, 3, 1))
    assert len(shown) == 1 and shown[0].date == date(2026, 3, 21)
    assert shown[0].source == "override" and shown[0].estimated_date == date(2026, 3, 20)


def test_overrides_are_limited() -> None:
    with pytest.raises(OccasionRefused, match="not_adjustable"):
        plan_override(CATALOG["new_year"], "2026", date(2026, 1, 2))
    with pytest.raises(OccasionRefused, match="override_out_of_range"):
        plan_override(CATALOG["eid_ul_fitr"], "1447", date(2026, 3, 24))
    with pytest.raises(OccasionRefused, match="unknown_occurrence"):
        plan_override(CATALOG["diwali"], "2031", date(2031, 10, 20))


def test_an_override_for_another_occurrence_changes_nothing() -> None:
    eid = CATALOG["eid_ul_fitr"]
    other = Override(eid.id, "1448", date(2027, 3, 11), date(2027, 3, 10))
    shown = expand([eid], [], [other], Region.PK, (date(2026, 3, 1), date(2026, 3, 31)),
                   date(2026, 3, 1))
    assert shown[0].source == "estimate"


def test_seasons_cross_the_new_year_and_show_as_ongoing() -> None:
    weddings = CATALOG["winter_wedding_season"]
    shown = expand([weddings], [], [], Region.PK, (date(2027, 1, 10), date(2027, 1, 20)),
                   date(2027, 1, 15))
    assert len(shown) == 1
    assert (shown[0].date, shown[0].end_date) == (date(2026, 11, 1), date(2027, 2, 28))
    assert shown[0].status == "ongoing" and shown[0].days_remaining == 0
    assert shown[0].timing is not None and shown[0].timing.phases[0].label == "Keep it visible"


def test_custom_occasions_follow_their_region() -> None:
    launch = CustomOccasion(uuid4(), "Autumn edit launch", date(2026, 10, 30), None,
                            Region.PK, ("#AutumnEdit",), 14, None)
    everywhere = CustomOccasion(uuid4(), "Sale", date(2026, 10, 1), date(2026, 10, 3), None,
                                (), 7, "Members first")
    window = (date(2026, 10, 1), date(2026, 10, 31))
    pk = expand([], [launch, everywhere], [], Region.PK, window, date(2026, 10, 20), "Zariya")
    assert [o.name for o in pk] == ["Sale", "Autumn edit launch"]
    assert pk[1].source == "custom" and pk[1].days_remaining == 10
    assert pk[1].hashtags == ("#AutumnEdit", "#Zariya") and pk[0].status == "past"
    india = expand([], [launch, everywhere], [], Region.IN, window, date(2026, 10, 20))
    assert [o.name for o in india] == ["Sale"]


def test_days_remaining_uses_the_business_local_date() -> None:
    late_evening_utc = datetime(2026, 3, 5, 20, 0, tzinfo=UTC)
    assert local_today(late_evening_utc, "Asia/Karachi") == date(2026, 3, 6)
    assert local_today(late_evening_utc, "America/New_York") == date(2026, 3, 5)
    eid = CATALOG["eid_ul_fitr"]
    shown = expand([eid], [], [], Region.PK, (date(2026, 3, 1), date(2026, 3, 31)),
                   local_today(late_evening_utc, "Asia/Karachi"))
    assert shown[0].days_remaining == 14
    on_the_day = expand([eid], [], [], Region.PK, (date(2026, 3, 1), date(2026, 3, 31)),
                        date(2026, 3, 20))
    assert on_the_day[0].status == "today" and on_the_day[0].days_remaining == 0


@pytest.mark.parametrize("name", ["Mars/Base", "../etc/passwd", "", "Asia/Karachi "])
def test_unknown_timezones_are_refused(name: str) -> None:
    with pytest.raises(OccasionRefused, match="invalid_timezone"):
        local_today(datetime(2026, 1, 1, tzinfo=UTC), name)


def test_windows_are_bounded() -> None:
    check_window(date(2026, 1, 1), date(2027, 2, 4))
    with pytest.raises(OccasionRefused, match="invalid_window"):
        check_window(date(2026, 1, 1), date(2027, 2, 6))
    with pytest.raises(OccasionRefused, match="invalid_window"):
        check_window(date(2026, 1, 2), date(2026, 1, 1))


def test_custom_input_is_cleaned_and_checked() -> None:
    cleaned = normalize_custom(CustomInput("  Launch ", date(2026, 5, 1), date(2026, 5, 1),
                                           None, ("Launch", "#launch", "#Launch"), 14, "  "))
    assert cleaned.name == "Launch" and cleaned.ends_on is None and cleaned.note is None
    assert cleaned.hashtags == ("#Launch", "#launch")
    for bad, field in [
        (CustomInput(" ", date(2026, 5, 1), None, None, (), 14, None), "required"),
        (CustomInput("x", date(2026, 5, 1), date(2026, 4, 1), None, (), 14, None), "ends_on"),
        (CustomInput("x", date(2026, 1, 1), date(2026, 6, 1), None, (), 14, None), "ends_on"),
        (CustomInput("x", date(2026, 5, 1), None, None, ("#bad tag",), 14, None), "hashtags"),
    ]:
        with pytest.raises(OccasionRefused, match=field if field == "required" else "invalid"):
            normalize_custom(bad)


def test_hashtags_add_the_brand_once() -> None:
    assert suggest_hashtags(["#Eid", "#eid", "#Sale"], "Noor Threads") == (
        "#Eid", "#Sale", "#NoorThreads")
    assert suggest_hashtags(["#Eid"], None) == ("#Eid",)


def test_timing_with_time_to_spare_has_three_phases() -> None:
    timing = advise(date(2026, 3, 20), None, date(2026, 2, 1), 28, "Festive")
    assert timing is not None and not timing.compressed
    assert timing.suggested_start == date(2026, 2, 20) and timing.ads_per_week == 2
    assert [p.label for p in timing.phases] == ["Set the direction", "Build momentum",
                                                 "Occasion day"]
    assert timing.phases[1].on == date(2026, 3, 13)


def test_timing_close_to_the_occasion_is_compressed() -> None:
    near = advise(date(2026, 3, 20), None, date(2026, 3, 15), 28, "Festive")
    assert near is not None and near.compressed and near.suggested_start == date(2026, 3, 15)
    assert near.ads_per_week == 5 and [p.label for p in near.phases] == ["Build momentum",
                                                                          "Occasion day"]
    day = advise(date(2026, 3, 20), None, date(2026, 3, 20), 28, "Festive")
    assert day is not None and day.ads_per_week == 7
    assert [p.label for p in day.phases] == ["Occasion day"]
    assert advise(date(2026, 3, 20), None, date(2026, 3, 21), 28, "Festive") is None


@given(st.integers(0, 120), st.integers(1, 60))
def test_timing_never_starts_before_today_or_after_the_occasion(days: int, lead: int) -> None:
    today = date(2026, 1, 1)
    timing = advise(today + timedelta(days=days), None, today, lead, "Warm")
    assert timing is not None
    assert today <= timing.suggested_start <= today + timedelta(days=days)
    assert [p.on for p in timing.phases] == sorted(p.on for p in timing.phases)


def test_alerts_include_day_14_and_exclude_day_15() -> None:
    eid = CATALOG["eid_ul_fitr"]
    window = (date(2026, 3, 1), date(2026, 3, 31))
    fourteen = expand([eid], [], [], Region.PK, window, date(2026, 3, 6))
    fifteen = expand([eid], [], [], Region.PK, window, date(2026, 3, 5))
    assert [o.days_remaining for o in due(fourteen)] == [ALERT_DAYS]
    assert due(fifteen) == []
    past = expand([eid], [], [], Region.PK, window, date(2026, 3, 21))
    assert due(past) == []


def test_alert_notice_names_the_estimate_and_the_start() -> None:
    eid = CATALOG["eid_ul_fitr"]
    shown = expand([eid], [], [], Region.PK, (date(2026, 3, 1), date(2026, 3, 31)),
                   date(2026, 3, 6))
    text = notice(shown[0])
    assert text.title == "Eid-ul-Fitr is in 14 days"
    assert text.body.startswith("Estimated date: 20 March 2026.")
    assert "occurrence=1447" in text.link


def test_dates_outside_the_calendar_are_refused() -> None:
    with pytest.raises(LunarDateError):
        from_gregorian(date(600, 1, 1))
    with pytest.raises(LunarDateError):
        to_gregorian(HijriDate(0, 1, 1))


def test_alert_wording_for_today_and_tomorrow() -> None:
    eid = CATALOG["eid_ul_fitr"]
    window = (date(2026, 3, 1), date(2026, 3, 31))
    today = expand([eid], [], [], Region.PK, window, date(2026, 3, 20))
    tomorrow = expand([eid], [], [], Region.PK, window, date(2026, 3, 19))
    assert notice(today[0]).title == "Eid-ul-Fitr is today"
    assert "Suggested start" not in notice(today[0]).body
    assert notice(tomorrow[0]).title == "Eid-ul-Fitr is tomorrow"


def test_a_naive_clock_is_a_programming_error() -> None:
    with pytest.raises(ValueError, match="timezone-aware"):
        local_today(datetime(2026, 1, 1), "Asia/Karachi")
