"""What a caller gets when something outside the request goes wrong. Every failure has the same
shape, because the website shows ``message`` to a person who is not technical."""

import asyncio
import logging
from typing import Any

import psycopg
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from psycopg_pool import PoolTimeout
from pydantic import BaseModel

from adaura.api.main import MAX_BODY_BYTES, create_app
from adaura.settings import ApiSettings


class Note(BaseModel):
    text: str


def app_with(error: Exception | None = None) -> FastAPI:
    app = create_app(ApiSettings(  # type: ignore[call-arg]
        _env_file=None, clerk_authorized_parties=["https://website.test"]))

    @app.get("/test/fails")
    async def fails() -> None:
        assert error is not None
        raise error

    @app.post("/test/json")
    async def reads_json(note: Note) -> int:
        return len(note.text)

    @app.post("/test/raw")
    async def reads_raw(request: Request) -> int:
        return len(await request.body())

    return app


def call(app: FastAPI, method: str, path: str, **kwargs: Any) -> Any:
    # As the server does it: an error is answered, not raised into the caller.
    return TestClient(app, raise_server_exceptions=False).request(method, path, **kwargs)


@pytest.mark.parametrize("error", [
    PoolTimeout("no connection within 10 s"),
    psycopg.OperationalError("server closed the connection"),
    psycopg.errors.QueryCanceled("statement timeout"),
], ids=["no free connection", "connection lost", "too slow"])
def test_a_database_that_does_not_answer_asks_to_try_again(
        error: Exception, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        answer = call(app_with(error), "GET", "/test/fails")
    assert answer.status_code == 503 and answer.headers["Retry-After"] == "2"
    assert answer.json()["code"] == "temporarily_unavailable"
    assert answer.json()["request_id"] == answer.headers["X-Request-ID"]
    assert type(error).__name__ in caplog.text  # an operator can see which it was


def test_an_unexpected_error_has_the_usual_shape_and_tells_nothing_internal(
        caplog: pytest.LogCaptureFixture) -> None:
    app = app_with(RuntimeError("secret detail"))
    site = "https://website.test"
    answer = call(app, "GET", "/test/fails", headers={"Origin": site})
    assert answer.status_code == 500
    body = answer.json()
    assert set(body) == {"code", "message", "request_id"} and body["code"] == "unexpected_error"
    assert "secret" not in answer.text
    # The same headers as any other answer: without them a browser hides the message.
    assert body["request_id"] == answer.headers["X-Request-ID"]
    assert answer.headers["Access-Control-Allow-Origin"] == site
    assert answer.headers["X-Content-Type-Options"] == "nosniff"
    # The log has the cause, and the request line says 500.
    failed = next(r for r in caplog.records if r.getMessage() == "unexpected_error")
    assert failed.exc_info is not None and failed.name == "adaura.api"


def test_an_address_that_does_not_exist_has_the_usual_shape() -> None:
    missing = call(app_with(), "GET", "/v1/nothing-here")
    assert (missing.status_code, missing.json()["code"]) == (404, "not_found")
    wrong = call(app_with(), "DELETE", "/health")
    assert (wrong.status_code, wrong.json()["code"]) == (405, "method_not_allowed")


@pytest.mark.parametrize("path", ["/test/json", "/test/raw", "/v1/webhooks/clerk"])
def test_a_message_that_is_too_large_is_refused_before_it_is_read_whole(path: str) -> None:
    app = app_with()
    app.state.clerk_webhook_secret, app.state.clerk_inbox = "secret", object()
    assert call(app, "POST", path, content=b"x" * (MAX_BODY_BYTES + 1)).status_code == 413

    chunk, sent = b"x" * 65_536, 0

    async def receive() -> dict[str, Any]:  # a caller that never says how much will come
        nonlocal sent
        sent += len(chunk)
        assert sent <= 2 * MAX_BODY_BYTES, "the API kept reading"
        return {"type": "http.request", "body": chunk, "more_body": True}

    answer: list[dict[str, Any]] = []

    async def send(message: dict[str, Any]) -> None:
        answer.append(message)

    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1",
             "method": "POST", "scheme": "https", "path": path, "raw_path": path.encode(),
             "root_path": "", "query_string": b"", "client": ("203.0.113.1", 1),
             "headers": [(b"content-type", b"application/json")], "server": ("api.test", 443)}
    asyncio.run(app(scope, receive, send))  # type: ignore[arg-type]
    assert answer[0]["status"] == 413


def test_a_message_of_the_largest_size_is_read() -> None:
    answer = call(app_with(), "POST", "/test/raw", content=b"x" * MAX_BODY_BYTES)
    assert answer.json() == MAX_BODY_BYTES
