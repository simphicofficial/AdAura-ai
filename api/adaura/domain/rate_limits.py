"""Request budgets per user and business (D20). A bucket names a kind of request."""

from dataclasses import dataclass
from enum import StrEnum


class Bucket(StrEnum):
    READ = "read"
    WRITE = "write"
    GENERATION = "generation"
    DECISION = "decision"
    # Free actions that still cost the platform work, such as drawing an overlay.
    FREE_EDIT = "free_edit"
    EVENTS = "events"
    WEBHOOK = "webhook"


@dataclass(frozen=True)
class Limit:
    requests: int
    window_seconds: int


LIMITS: dict[Bucket, Limit] = {
    Bucket.READ: Limit(300, 60),
    Bucket.WRITE: Limit(60, 60),
    Bucket.GENERATION: Limit(10, 60),
    Bucket.DECISION: Limit(20, 60),
    Bucket.FREE_EDIT: Limit(30, 60),
    Bucket.EVENTS: Limit(10, 60),
    Bucket.WEBHOOK: Limit(600, 60),
}
