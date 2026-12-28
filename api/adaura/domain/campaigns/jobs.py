"""Durable job records: what runs, for whom, and how it ended (FR-119 to FR-126). Pure."""

import random
from dataclasses import dataclass
from datetime import timedelta
from enum import StrEnum
from uuid import UUID


class JobStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    WAITING_FOR_DECISION = "waiting_for_decision"
    RETRYING = "retrying"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


TERMINAL = frozenset({JobStatus.SUCCEEDED, JobStatus.FAILED})
# What a member reads when every attempt was used up without a better reason.
GAVE_UP_MESSAGE = "This could not be finished. Please try again later."


class QueuePool(StrEnum):
    INTERACTIVE = "interactive"
    PUBLISH = "publish"
    BATCH = "batch"


def operation_key(kind: str, subject_id: UUID, token: str) -> str:
    """One key per business operation: a replayed message or outbox row maps to the same job.
    ``token`` distinguishes attempts the user asked for, such as a retry."""
    return f"{kind}:{subject_id}:{token}"


class FailureClass(StrEnum):
    """How a failed attempt is handled (AGENT-WORKFLOW: classify before retrying)."""

    TRANSIENT = "transient"  # Network blip, provider 5xx: retry with backoff.
    RATE_LIMITED = "rate_limited"  # Provider throttled: retry, honouring Retry-After.
    INVALID_INPUT = "invalid_input"  # Retrying cannot help: fail now.
    STALE_APPROVAL = "stale_approval"  # The approved version changed: fail, ask again.
    AMBIGUOUS_EXTERNAL = "ambiguous_external"  # Remote outcome unknown: reconcile, never resend.


RETRYABLE = frozenset({FailureClass.TRANSIENT, FailureClass.RATE_LIMITED})


class JobFailure(Exception):
    """Raised by task code to say how an attempt failed. ``code`` is a short machine code
    stored on the job; ``user_message`` is safe to show."""

    def __init__(
        self,
        failure: FailureClass,
        code: str,
        user_message: str,
        retry_after: timedelta | None = None,
    ) -> None:
        super().__init__(code)
        self.failure = failure
        self.code = code
        self.user_message = user_message
        self.retry_after = retry_after


@dataclass(frozen=True)
class RetryPolicy:
    max_attempts: int = 3
    base: timedelta = timedelta(seconds=5)
    cap: timedelta = timedelta(minutes=10)

    def __post_init__(self) -> None:
        if self.max_attempts < 1:
            raise ValueError("max_attempts must be at least 1")
        if self.base <= timedelta(0) or self.cap < self.base:
            raise ValueError("base must be positive and no larger than cap")


NO_RETRY = RetryPolicy(max_attempts=1)


def should_retry(policy: RetryPolicy, failure: FailureClass, attempt: int) -> bool:
    """``attempt`` is the attempt that just failed, counted from 1."""
    return failure in RETRYABLE and attempt < policy.max_attempts


def next_delay(
    policy: RetryPolicy,
    attempt: int,
    retry_after: timedelta | None = None,
    rng: random.Random | None = None,
) -> timedelta:
    """Exponential backoff with full jitter, never shorter than a provider's Retry-After and
    never longer than the cap (unless the provider asked for longer)."""
    exponent = min(max(attempt - 1, 0), 30)  # 2**30 x base already exceeds any sane cap.
    ceiling = min(policy.cap, policy.base * (2**exponent))
    jittered = ceiling * (rng or random).random()  # noqa: S311 -- jitter, not a secret
    delay = max(jittered, policy.base / 2)
    if retry_after is not None:
        delay = max(delay, retry_after)
    return delay
