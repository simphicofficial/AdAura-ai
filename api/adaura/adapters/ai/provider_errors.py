"""How a provider failure is classified, in one place for every model adapter.

A model call can fail in four ways that matter to a job:

* ``model_rate_limited``: too many requests right now. Waiting a little helps.
* ``model_quota_exhausted``: the provider's quota for the day is used up. Waiting a little
  does not help; nothing will be answered until the provider's daily reset (midnight Pacific
  time for Gemini). A job must not spend its retries on it.
* ``model_unavailable``: an outage or a timeout. The job retries with backoff.
* ``model_gone`` and ``model_refused``: asking again will not change the answer.

Gemini answers both kinds of limit with HTTP 429. The difference is only in the error body:
a ``QuotaFailure`` detail whose quota id or metric names a per-day limit, or a message that
says so. The exact strings are not part of Google's documented contract, so the check is
deliberately loose, and a caller must not rely on it alone: a 429 that could not be told
apart is treated as a short rate limit, and the caller's own retry ladder climbs to the
daily reset by itself (``domain/creative/review_queue.py``, ``retry_at``).
"""

import json
from typing import Any

from adaura.domain.campaigns.jobs import FailureClass

RATE_LIMITED = "model_rate_limited"
QUOTA_EXHAUSTED = "model_quota_exhausted"
UNAVAILABLE = "model_unavailable"
GONE = "model_gone"
REFUSED = "model_refused"
# The model answered, but the answer could not be read.
OUTPUT_INVALID = "model_output_invalid"

# How a per-day limit shows in a 429 body: quota ids such as
# "GenerateRequestsPerDayPerProjectPerModel-FreeTier", metrics such as
# ".../generate_content_free_tier_requests" with a "per day" description.
_DAILY_MARKS = ("perday", "per day", "per_day", "requests/day", "daily")
_TRANSPORTS = ("httpx", "httpcore", "aiohttp")


class ModelCallError(Exception):
    """A model call that produced nothing usable. It still carries the tokens the provider
    counted, so a refused call is metered too. Each adapter raises its own subclass; the
    workers handle them all the same way (``workers/creative_calls.py``)."""

    def __init__(self, failure: FailureClass, code: str, message: str, *,
                 input_tokens: int = 0, output_tokens: int = 0) -> None:
        super().__init__(code)
        self.failure = failure
        self.code = code
        self.message = message
        self.input_tokens = input_tokens
        self.output_tokens = output_tokens

    @property
    def passing(self) -> bool:
        """Whether the same call may work in a little while. A used-up daily amount does not
        pass, although its class is a rate limit."""
        return (self.failure in (FailureClass.TRANSIENT, FailureClass.RATE_LIMITED)
                and self.code != QUOTA_EXHAUSTED)


# The failure class of each reason.
FAILURES = {
    RATE_LIMITED: FailureClass.RATE_LIMITED,
    QUOTA_EXHAUSTED: FailureClass.RATE_LIMITED,
    UNAVAILABLE: FailureClass.TRANSIENT,
    GONE: FailureClass.INVALID_INPUT,
    REFUSED: FailureClass.INVALID_INPUT,
}


def daily_quota(details: Any, message: str | None = None) -> bool:
    """Whether a 429 names a per-day quota, from its body and message."""
    try:
        body = json.dumps(details, default=str) if details is not None else ""
    except (TypeError, ValueError):
        body = str(details)
    text = f"{body} {message or ''}".casefold()
    return any(mark in text for mark in _DAILY_MARKS)


def classify(code: int | None, details: Any = None,
             message: str | None = None) -> tuple[FailureClass, str]:
    """The failure class and code for a provider's HTTP status. ``None`` is a call that got
    no answer at all."""
    if code == 429:
        name = QUOTA_EXHAUSTED if daily_quota(details, message) else RATE_LIMITED
    elif code is None or code >= 500 or code == 408:
        name = UNAVAILABLE
    elif code == 404:
        name = GONE
    else:
        name = REFUSED
    return FAILURES[name], name


def is_transport_error(error: BaseException) -> bool:
    """A network failure below the SDK: handled like an outage, never hidden as a bug."""
    return (isinstance(error, TimeoutError | OSError)
            or type(error).__module__.split(".")[0] in _TRANSPORTS)
