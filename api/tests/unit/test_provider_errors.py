"""One classification of provider failures for every model adapter."""

from typing import Any

import pytest

from adaura.adapters.ai import provider_errors
from adaura.domain.campaigns.jobs import FailureClass


class Disconnected(Exception):
    __module__ = "httpx"


DAILY = {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded.",
                   "details": [{"@type": "type.googleapis.com/google.rpc.QuotaFailure",
                                "violations": [{"quotaId":
                                                "GenerateRequestsPerDayPerProjectPerModel"}]}]}}
MINUTE = {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded.",
                    "details": [{"@type": "type.googleapis.com/google.rpc.QuotaFailure",
                                 "violations": [{"quotaId":
                                                 "GenerateRequestsPerMinutePerProjectPerModel"}]},
                                {"@type": "type.googleapis.com/google.rpc.RetryInfo",
                                 "retryDelay": "34s"}]}}


@pytest.mark.parametrize(("details", "message", "daily"), [
    (DAILY, None, True),
    (MINUTE, None, False),
    (None, "You exceeded your current quota: requests per day", True),
    (None, "Daily limit reached", True),
    ({"error": {"details": [{"quotaMetric": "generate_requests_per_day"}]}}, None, True),
    (None, "Resource has been exhausted (e.g. check quota).", False),
    (None, None, False),
    (object(), "too many requests", False),
])
def test_a_daily_quota_is_told_from_a_short_rate_limit(details: Any, message: str | None,
                                                      daily: bool) -> None:
    assert provider_errors.daily_quota(details, message) is daily
    expected = (provider_errors.QUOTA_EXHAUSTED if daily else provider_errors.RATE_LIMITED)
    assert provider_errors.classify(429, details, message) == (
        FailureClass.RATE_LIMITED, expected)


def test_only_a_429_is_ever_a_quota() -> None:
    assert provider_errors.classify(503, DAILY) == (
        FailureClass.TRANSIENT, provider_errors.UNAVAILABLE)
    assert provider_errors.classify(None) == (FailureClass.TRANSIENT, provider_errors.UNAVAILABLE)
    assert provider_errors.is_transport_error(TimeoutError())
    assert provider_errors.is_transport_error(Disconnected())
    assert not provider_errors.is_transport_error(RuntimeError("bug"))
