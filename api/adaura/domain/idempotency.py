"""Idempotent commands (DATA-AND-API: one effect per client key).

A client sends ``Idempotency-Key`` with a command. The first request with a key runs; a
repeat with the same body replays the stored response; a repeat with a different body is a
conflict. A key whose first request is still running answers "in progress", unless that run
has been silent long enough to be presumed dead, in which case the repeat takes it over.
"""

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Any

KEY_MAX = 255
STALE_AFTER = timedelta(minutes=2)


class InvalidKey(ValueError):
    pass


def validate_key(raw: str | None) -> str:
    if raw is None or not raw.strip():
        raise InvalidKey("missing")
    key = raw.strip()
    if len(key) > KEY_MAX or not key.isprintable():
        raise InvalidKey("malformed")
    return key


def request_hash(command: str, payload: Any) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(f"{command}\n{canonical}".encode()).hexdigest()


@dataclass(frozen=True)
class StoredKey:
    request_hash: str
    created_at: datetime
    expires_at: datetime
    completed_at: datetime | None
    response_status: int | None
    response_body: Any


class Decision(StrEnum):
    RUN = "run"
    REPLAY = "replay"
    CONFLICT = "conflict"
    IN_PROGRESS = "in_progress"
    TAKE_OVER = "take_over"


def decide(stored: StoredKey | None, incoming_hash: str, now: datetime,
           stale_after: timedelta = STALE_AFTER) -> Decision:
    if stored is None or stored.expires_at <= now:
        return Decision.RUN
    if stored.request_hash != incoming_hash:
        return Decision.CONFLICT
    if stored.completed_at is not None:
        return Decision.REPLAY
    if now - stored.created_at >= stale_after:
        return Decision.TAKE_OVER
    return Decision.IN_PROGRESS
