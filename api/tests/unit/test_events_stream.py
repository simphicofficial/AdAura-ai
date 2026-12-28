"""Server-sent events: replay, reset, tenant isolation, membership end and stream limits."""

from datetime import UTC, datetime
from uuid import uuid4

import fakeredis
from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.events import ProgressEvent
from adaura.adapters.rate_limit import RedisStreamSlots
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.events import StreamConfig, router
from adaura.domain.identity.roles import MemberRole
from adaura.settings import ApiSettings

A = Member(uuid4(), uuid4(), uuid4(), MemberRole.VIEWER, "user_a", "org_a")
B = Member(uuid4(), uuid4(), uuid4(), MemberRole.OWNER, "user_b", "org_b")


def event(sequence: int) -> ProgressEvent:
    return ProgressEvent(sequence, "job.progress", uuid4(), "fetch", None, f"step {sequence}",
                         {"n": sequence}, datetime.now(UTC))


class Store:
    def __init__(self) -> None:
        self.events = {A.business_id: [event(1), event(2), event(3)],
                       B.business_id: [event(1), event(2), event(3), event(4), event(5)]}

    async def after(self, member: Member, sequence: int, limit: int) -> list[ProgressEvent]:
        rows = self.events[member.business_id]
        return [e for e in rows if e.sequence > sequence][:limit]

    async def last_sequence(self, member: Member) -> int:
        return max((e.sequence for e in self.events[member.business_id]), default=0)


class Members:
    def __init__(self, active: bool = True) -> None:
        self.active = active

    async def resolve(self, clerk_user_id: str, clerk_org_id: str) -> Member | None:
        return A if self.active else None


def build(member: Member = A, *, active: bool = True, max_seconds: float = 0.05,
          recheck: float = 60.0) -> tuple[TestClient, FastAPI]:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.events = Store()
    app.state.members = Members(active)
    app.state.stream_config = StreamConfig(poll_seconds=0.01, heartbeat_seconds=0.0,
                                           recheck_seconds=recheck, max_seconds=max_seconds,
                                           streams_per_user=1)
    app.dependency_overrides[current_member] = lambda: member
    return TestClient(app), app


def frames(text: str) -> list[dict[str, str]]:
    out = []
    for block in text.strip().split("\n\n"):
        fields: dict[str, str] = {}
        for line in block.splitlines():
            key, _, value = line.partition(": ")
            fields[key] = value
        out.append(fields)
    return out


def ids(text: str) -> list[str]:
    return [f["id"] for f in frames(text) if f.get("event") == "progress"]


def test_replays_after_the_last_event_id_for_this_business_only() -> None:
    client, _ = build()
    response = client.get("/v1/events", headers={"Last-Event-ID": "1"})
    assert response.headers["content-type"].startswith("text/event-stream")
    assert ids(response.text) == ["2", "3"]
    assert frames(response.text)[-1] == {"event": "closed", "data": '{"reason":"reconnect"}'}


def test_a_new_stream_starts_at_the_current_end() -> None:
    client, _ = build()
    assert ids(client.get("/v1/events").text) == []


def test_a_cursor_past_the_end_is_reset() -> None:
    client, _ = build()
    parsed = frames(client.get("/v1/events", params={"after": "5"}).text)
    reset = next(f for f in parsed if f.get("event") == "reset")
    assert reset["id"] == "3" and reset["data"] == '{"last_event_id":3}'


def test_another_business_never_sees_these_events() -> None:
    client, _ = build(B)
    text = client.get("/v1/events", headers={"Last-Event-ID": "3"}).text
    assert ids(text) == ["4", "5"]


def test_a_removed_member_is_closed_out() -> None:
    client, _ = build(active=False, recheck=0.0, max_seconds=5)
    parsed = frames(client.get("/v1/events", headers={"Last-Event-ID": "3"}).text)
    assert parsed[-1]["data"] == '{"reason":"membership_ended"}'


def test_heartbeats_keep_idle_streams_open() -> None:
    client, _ = build()
    assert ": keep-alive" in client.get("/v1/events").text


def test_a_malformed_cursor_is_400() -> None:
    client, _ = build()
    assert client.get("/v1/events", headers={"Last-Event-ID": "-1"}).status_code == 400


def test_open_streams_per_user_are_capped_and_released() -> None:
    client, app = build()
    redis = fakeredis.FakeAsyncRedis()
    app.state.stream_slots = RedisStreamSlots(redis, "t", 60)
    assert client.get("/v1/events").status_code == 200  # released when the stream ended
    assert client.get("/v1/events").status_code == 200


def test_slots_refuse_past_the_limit_until_one_is_released() -> None:
    import asyncio

    async def scenario() -> list[bool]:
        slots = RedisStreamSlots(fakeredis.FakeAsyncRedis(), "t", 60)
        first = await slots.acquire("u", 1)
        second = await slots.acquire("u", 1)
        await slots.release("u")
        third = await slots.acquire("u", 1)
        return [first, second, third]

    assert asyncio.run(scenario()) == [True, False, True]


def test_a_stream_ends_itself_before_the_ingress_would_cut_it() -> None:
    """Azure Container Apps documents a 240 s request limit and does not say whether a stream
    that keeps sending counts. Ending first is right either way: a clean ``closed`` event."""
    ingress_seconds = 240
    settings = ApiSettings(_env_file=None)  # type: ignore[call-arg]
    longest = settings.stream_max_seconds + StreamConfig().poll_seconds
    assert longest < ingress_seconds
    assert StreamConfig().max_seconds == settings.stream_max_seconds
