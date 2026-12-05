"""Server-sent progress events for the member's business (FR-123, FR-124).

Postgres is the source of truth: the stream replays ``progress_events`` after the client's
``Last-Event-ID`` for this business only, then waits for a Redis wakeup or the poll interval
and reads again, so a lost wakeup delays an event but never drops it.

- A cursor past the end (another environment, restored database) gets ``event: reset`` with
  the current last ID; the client reloads its state and continues from there.
- A comment line every heartbeat interval keeps proxies from closing an idle stream.
- Membership is rechecked periodically; a removed member gets ``event: closed`` and the stream
  ends. Every stream also ends after ``max_seconds`` so the client reconnects with a fresh
  session token (Clerk tokens are short-lived; the stream itself is authorized at connect).
- Each user may hold a limited number of open streams.
"""

import asyncio
import json
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import StreamingResponse

from adaura.adapters.events import EventStore, ProgressEvent, listen
from adaura.adapters.rate_limit import StreamSlots
from adaura.adapters.tenancy import Member, MemberStore
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import rate_limited
from adaura.api.errors import ApiError
from adaura.domain.rate_limits import Bucket

router = APIRouter(prefix="/v1", tags=["events"])


@dataclass(frozen=True)
class StreamConfig:
    poll_seconds: float = 2.0
    heartbeat_seconds: float = 15.0
    recheck_seconds: float = 60.0
    max_seconds: float = 900.0
    batch: int = 100
    streams_per_user: int = 5
    prefix: str = "adaura"


def frame(event: str, data: Any, event_id: int | None = None) -> str:
    lines = [f"event: {event}"]
    if event_id is not None:
        lines.insert(0, f"id: {event_id}")
    lines.append("data: " + json.dumps(data, separators=(",", ":"), default=str))
    return "\n".join(lines) + "\n\n"


def progress_frame(e: ProgressEvent) -> str:
    return frame("progress", {
        "id": e.sequence, "type": e.event_type, "job_id": e.job_id, "step": e.step,
        "outcome": e.outcome, "message": e.message, "data": e.data, "created_at": e.created_at,
    }, e.sequence)


def parse_cursor(raw: str | None) -> int | None:
    if raw is None or raw.strip() == "":
        return None
    value = raw.strip()
    if not value.isdigit() or len(value) > 18:
        raise ApiError(400, "invalid_event_id", "Last-Event-ID must be a non-negative integer.")
    return int(value)


async def still_member(members: MemberStore | None, member: Member) -> bool:
    if members is None:
        return True
    current = await members.resolve(member.clerk_user_id, member.clerk_org_id)
    return current is not None and current.business_id == member.business_id


async def stream_events(
    request: Request, member: Member, store: EventStore, cursor: int | None,
    config: StreamConfig,
) -> AsyncIterator[str]:
    members: MemberStore | None = getattr(request.app.state, "members", None)
    redis = getattr(request.app.state, "redis", None)
    started = last_beat = last_check = time.monotonic()
    yield f"retry: {int(config.poll_seconds * 1000)}\n\n"
    last = await store.last_sequence(member)
    if cursor is None:
        cursor = last
    elif cursor > last:
        yield frame("reset", {"last_event_id": last}, last)
        cursor = last
    async with listen(redis, config.prefix, member.business_id) as listener:
        while True:
            events = await store.after(member, cursor, config.batch)
            for event in events:
                yield progress_frame(event)
                cursor = event.sequence
            now = time.monotonic()
            if now - started >= config.max_seconds:
                yield frame("closed", {"reason": "reconnect"})
                return
            if now - last_check >= config.recheck_seconds:
                last_check = now
                if not await still_member(members, member):
                    yield frame("closed", {"reason": "membership_ended"})
                    return
            if now - last_beat >= config.heartbeat_seconds:
                last_beat = now
                yield ": keep-alive\n\n"
            if await request.is_disconnected():
                return
            if len(events) < config.batch:
                await listener.wait(config.poll_seconds)


@router.get(
    "/events",
    response_class=StreamingResponse,
    dependencies=[Depends(rate_limited(Bucket.EVENTS))],
    responses={200: {"content": {"text/event-stream": {}}}},
)
async def get_events(
    request: Request,
    member: Annotated[Member, Depends(current_member)],
    last_event_id: Annotated[str | None, Header(alias="Last-Event-ID")] = None,
    after: str | None = None,
) -> StreamingResponse:
    store: EventStore | None = getattr(request.app.state, "events", None)
    if store is None:
        raise ApiError(503, "service_unavailable", "This service is not configured yet.")
    config: StreamConfig = getattr(request.app.state, "stream_config", None) or StreamConfig()
    cursor = parse_cursor(last_event_id if last_event_id is not None else after)
    slots: StreamSlots | None = getattr(request.app.state, "stream_slots", None)
    scope = f"{member.business_id}:{member.user_id}"
    if slots is not None and not await slots.acquire(scope, config.streams_per_user):
        raise ApiError(429, "too_many_streams", "Too many open event streams. Close one first.",
                       {"Retry-After": "5"})

    async def body() -> AsyncIterator[str]:
        try:
            async for chunk in stream_events(request, member, store, cursor, config):
                yield chunk
        except asyncio.CancelledError:
            raise
        finally:
            if slots is not None:
                await slots.release(scope)

    return StreamingResponse(
        body(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
