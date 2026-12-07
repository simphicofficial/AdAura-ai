from datetime import UTC, datetime, timedelta, timezone

from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.billing.spend_guard import Caps, Spend, Verdict, check, next_reset

CAPS = Caps(calls_per_business=200, usd_micros_per_business=5_000_000,
            usd_micros_global=50_000_000)
NOON = datetime(2026, 12, 7, 12, tzinfo=UTC)
amounts = st.integers(min_value=0, max_value=10**12)
moments = st.datetimes(min_value=datetime(2026, 1, 1), max_value=datetime(2030, 1, 1),
                       timezones=st.sampled_from([UTC, timezone(timedelta(hours=5)),
                                                  timezone(timedelta(hours=-8))]))


def test_spend_under_every_cap_is_allowed() -> None:
    assert check(Spend(0, 0, 0), CAPS, NOON) == Verdict(True)
    assert check(Spend(199, 4_999_999, 49_999_999), CAPS, NOON).allowed


def test_a_business_cap_is_reached_at_the_limit_not_after_it() -> None:
    midnight = datetime(2026, 12, 8, tzinfo=UTC)
    for spend in (Spend(200, 0, 0), Spend(0, 5_000_000, 5_000_000), Spend(999, 0, 0)):
        verdict = check(spend, CAPS, NOON)
        assert (verdict.allowed, verdict.code, verdict.resets_at) == (
            False, "ai_budget_reached", midnight)


def test_the_platform_cap_pauses_everyone() -> None:
    verdict = check(Spend(1, 1, 50_000_000), CAPS, NOON)
    assert (verdict.allowed, verdict.code) == (False, "ai_paused")
    # A business over its own cap is told about that one: it is the one it can wait out.
    assert check(Spend(200, 0, 50_000_000), CAPS, NOON).code == "ai_budget_reached"


def test_a_cap_of_zero_allows_nothing() -> None:
    assert check(Spend(0, 0, 0), Caps(0, 5_000_000, 50_000_000), NOON).code == \
        "ai_budget_reached"
    assert check(Spend(0, 0, 0), Caps(200, 0, 50_000_000), NOON).code == "ai_budget_reached"
    assert check(Spend(0, 0, 0), Caps(200, 5_000_000, 0), NOON).code == "ai_paused"


def test_the_day_turns_at_midnight_utc() -> None:
    last_second = datetime(2026, 12, 7, 23, 59, 59, tzinfo=UTC)
    first_second = datetime(2026, 12, 8, 0, 0, 0, tzinfo=UTC)
    assert next_reset(last_second) == first_second
    # Exactly at midnight the next reset is a full day away, never "now".
    assert next_reset(first_second) == datetime(2026, 12, 9, tzinfo=UTC)
    # A caller in another time zone gets the same UTC boundary.
    karachi = datetime(2026, 12, 8, 3, 0, tzinfo=timezone(timedelta(hours=5)))
    assert next_reset(karachi) == first_second


def test_retry_after_is_whole_seconds_until_the_reset() -> None:
    verdict = check(Spend(200, 0, 0), CAPS, datetime(2026, 12, 7, 23, 59, 59, tzinfo=UTC))
    assert verdict.retry_after(datetime(2026, 12, 7, 23, 59, 59, tzinfo=UTC)) == 2
    assert verdict.retry_after(datetime(2026, 12, 7, 23, 59, 59, 900_000, tzinfo=UTC)) == 1
    assert Verdict(True).retry_after(NOON) == 0


@given(now=moments)
def test_the_reset_is_always_a_future_utc_midnight_within_a_day(now: datetime) -> None:
    reset = next_reset(now)
    assert reset > now
    assert reset - now <= timedelta(days=1)
    assert (reset.hour, reset.minute, reset.second, reset.microsecond) == (0, 0, 0, 0)
    assert reset.utcoffset() == timedelta(0)


@given(calls=amounts, business=amounts, platform=amounts, cap_calls=amounts,
       cap_business=amounts, cap_global=amounts, now=moments)
def test_a_call_is_allowed_exactly_when_every_total_is_under_its_cap(
    calls: int, business: int, platform: int, cap_calls: int, cap_business: int,
    cap_global: int, now: datetime,
) -> None:
    verdict = check(Spend(calls, business, platform),
                    Caps(cap_calls, cap_business, cap_global), now)
    under = calls < cap_calls and business < cap_business and platform < cap_global
    assert verdict.allowed == under
    if under:
        assert verdict.code is None and verdict.resets_at is None
    else:
        assert verdict.code in ("ai_budget_reached", "ai_paused")
        assert verdict.resets_at is not None and verdict.resets_at > now
        assert verdict.retry_after(now) >= 1
