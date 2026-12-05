import random
from datetime import timedelta

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.campaigns.jobs import (
    FailureClass,
    RetryPolicy,
    next_delay,
    should_retry,
)

POLICY = RetryPolicy(max_attempts=4, base=timedelta(seconds=2), cap=timedelta(seconds=60))


def test_only_transient_failures_retry_and_only_while_attempts_remain() -> None:
    assert should_retry(POLICY, FailureClass.TRANSIENT, 1)
    assert should_retry(POLICY, FailureClass.RATE_LIMITED, 3)
    assert not should_retry(POLICY, FailureClass.TRANSIENT, 4)
    for failure in (
        FailureClass.INVALID_INPUT,
        FailureClass.STALE_APPROVAL,
        FailureClass.AMBIGUOUS_EXTERNAL,
    ):
        assert not should_retry(POLICY, failure, 1)


@given(st.integers(min_value=1, max_value=50), st.integers(min_value=0, max_value=2**32))
def test_delay_stays_between_half_base_and_cap(attempt: int, seed: int) -> None:
    delay = next_delay(POLICY, attempt, rng=random.Random(seed))  # noqa: S311
    assert POLICY.base / 2 <= delay <= POLICY.cap


def test_provider_retry_after_is_honoured_even_beyond_the_cap() -> None:
    delay = next_delay(POLICY, 1, retry_after=timedelta(minutes=5), rng=random.Random(1))  # noqa: S311
    assert delay == timedelta(minutes=5)


@pytest.mark.parametrize(
    ("max_attempts", "base", "cap"),
    [(0, 1, 2), (1, 0, 2), (1, 3, 2)],
)
def test_invalid_policies_are_refused(max_attempts: int, base: int, cap: int) -> None:
    with pytest.raises(ValueError):
        RetryPolicy(max_attempts, timedelta(seconds=base), timedelta(seconds=cap))
