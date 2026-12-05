"""Idempotency-Key decisions and the command wrapper (one effect per key)."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from adaura.adapters.idempotency import Begin
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.guards import run_idempotent
from adaura.api.errors import ApiError, install_error_handlers
from adaura.domain.idempotency import (
    Decision,
    InvalidKey,
    StoredKey,
    decide,
    request_hash,
    validate_key,
)
from adaura.domain.identity.roles import MemberRole

NOW = datetime(2026, 12, 5, 12, tzinfo=UTC)
MEMBER = Member(uuid4(), uuid4(), uuid4(), MemberRole.OWNER, "user_A", "org_1")


def stored(**changes: Any) -> StoredKey:
    values: dict[str, Any] = {
        "request_hash": "h", "created_at": NOW - timedelta(seconds=5),
        "expires_at": NOW + timedelta(hours=1), "completed_at": None,
        "response_status": None, "response_body": None,
    }
    values.update(changes)
    return StoredKey(**values)


@pytest.mark.parametrize(
    ("row", "incoming", "expected"),
    [
        (None, "h", Decision.RUN),
        (stored(expires_at=NOW), "h", Decision.RUN),
        (stored(), "other", Decision.CONFLICT),
        (stored(completed_at=NOW, response_status=201), "h", Decision.REPLAY),
        (stored(), "h", Decision.IN_PROGRESS),
        (stored(created_at=NOW - timedelta(minutes=2)), "h", Decision.TAKE_OVER),
    ],
)
def test_decisions(row: StoredKey | None, incoming: str, expected: Decision) -> None:
    assert decide(row, incoming, NOW) is expected


@pytest.mark.parametrize("raw", [None, "", "   ", "x" * 256, "bad\nkey"])
def test_malformed_keys_are_refused(raw: str | None) -> None:
    with pytest.raises(InvalidKey):
        validate_key(raw)


def test_the_request_hash_ignores_key_order_but_not_values() -> None:
    assert request_hash("c", {"a": 1, "b": 2}) == request_hash("c", {"b": 2, "a": 1})
    assert request_hash("c", {"a": 1}) != request_hash("c", {"a": 2})
    assert request_hash("c", {"a": 1}) != request_hash("d", {"a": 1})


class FakeKeys:
    def __init__(self) -> None:
        self.rows: dict[str, dict[str, Any]] = {}

    async def begin(self, member: Member, command: str, key: str, fingerprint: str) -> Begin:
        row = self.rows.get(key)
        if row is None:
            self.rows[key] = {"id": uuid4(), "hash": fingerprint, "done": False}
            return Begin(Decision.RUN, self.rows[key]["id"])
        if row["hash"] != fingerprint:
            return Begin(Decision.CONFLICT, row["id"])
        if row["done"]:
            return Begin(Decision.REPLAY, row["id"], row["status"], row["body"])
        return Begin(Decision.IN_PROGRESS, row["id"])

    async def complete(self, member: Member, record_id: UUID, status: int, body: Any) -> None:
        for row in self.rows.values():
            if row["id"] == record_id:
                row.update(done=True, status=status, body=body)

    async def abandon(self, member: Member, record_id: UUID) -> None:
        self.rows = {k: v for k, v in self.rows.items() if v["id"] != record_id}


def build(outcome: list[Any]) -> tuple[TestClient, FakeKeys, list[int]]:
    app = FastAPI()
    install_error_handlers(app)
    keys, calls = FakeKeys(), []
    app.state.idempotency = keys

    @app.post("/things")
    async def create(request: Request, body: dict[str, Any]) -> Any:
        async def handler() -> tuple[int, Any]:
            calls.append(1)
            result = outcome[0]
            if isinstance(result, Exception):
                raise result
            return 201, {"id": result, **body}

        return await run_idempotent(request, MEMBER, "things.create", body, handler)

    return TestClient(app, raise_server_exceptions=False), keys, calls


def test_a_repeat_replays_the_first_response_without_running_again() -> None:
    client, _, calls = build(["t1"])
    first = client.post("/things", json={"n": 1}, headers={"Idempotency-Key": "k1"})
    again = client.post("/things", json={"n": 1}, headers={"Idempotency-Key": "k1"})
    assert first.status_code == again.status_code == 201
    assert again.json() == first.json() and again.headers["Idempotent-Replayed"] == "true"
    assert len(calls) == 1


def test_a_different_body_under_the_same_key_conflicts() -> None:
    client, _, calls = build(["t1"])
    client.post("/things", json={"n": 1}, headers={"Idempotency-Key": "k1"})
    response = client.post("/things", json={"n": 2}, headers={"Idempotency-Key": "k1"})
    assert response.status_code == 409 and response.json()["code"] == "idempotency_conflict"
    assert len(calls) == 1


def test_a_missing_key_is_refused_before_running() -> None:
    client, _, calls = build(["t1"])
    response = client.post("/things", json={"n": 1})
    assert response.status_code == 400 and response.json()["code"] == "idempotency_key_required"
    assert not calls


def test_a_definite_refusal_is_replayed_and_a_crash_frees_the_key() -> None:
    outcome: list[Any] = [ApiError(409, "stale", "Reload.")]
    client, keys, calls = build(outcome)
    assert client.post("/things", json={}, headers={"Idempotency-Key": "a"}).status_code == 409
    replay = client.post("/things", json={}, headers={"Idempotency-Key": "a"})
    assert replay.status_code == 409 and replay.json()["code"] == "stale" and len(calls) == 1

    outcome[0] = RuntimeError("boom")
    assert client.post("/things", json={}, headers={"Idempotency-Key": "b"}).status_code == 500
    assert "b" not in keys.rows
    outcome[0] = "t2"
    assert client.post("/things", json={}, headers={"Idempotency-Key": "b"}).status_code == 201
