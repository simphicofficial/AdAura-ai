"""Durable job records: what runs, for whom, and how it ended (FR-119 to FR-126). Pure."""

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


class QueuePool(StrEnum):
    INTERACTIVE = "interactive"
    PUBLISH = "publish"
    BATCH = "batch"


def operation_key(kind: str, subject_id: UUID, token: str) -> str:
    """One key per business operation: a replayed message or outbox row maps to the same job.
    ``token`` distinguishes attempts the user asked for, such as a retry."""
    return f"{kind}:{subject_id}:{token}"
