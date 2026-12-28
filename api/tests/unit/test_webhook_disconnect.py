"""A provider that hangs up before its message was read. Seen live 83 times in nine days
(December 2026): the API was still waking up. Clerk, Paddle and Resend all send again."""

from typing import Any

import pytest
from fastapi import FastAPI

from adaura.api.errors import CLIENT_CLOSED_REQUEST, install_error_handlers
from adaura.api.routes.webhooks import router

pytestmark = pytest.mark.anyio


class Untouched:
    """A store that must not be used: nothing was received, so nothing may be saved."""

    def __getattr__(self, name: str) -> Any:
        raise AssertionError(f"{name} was used without a message")


@pytest.mark.parametrize("provider", ["clerk", "paddle", "resend"])
async def test_a_provider_that_hangs_up_is_not_a_crash(provider: str) -> None:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    for name in ("clerk", "paddle", "resend"):
        setattr(app.state, f"{name}_webhook_secret", "secret")
    app.state.clerk_inbox = app.state.paddle_inbox = app.state.emails = Untouched()
    sent: list[dict[str, Any]] = []

    async def receive() -> dict[str, Any]:
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        sent.append(message)

    path = f"/v1/webhooks/{provider}"
    await app({"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1",
               "method": "POST", "scheme": "https", "path": path, "raw_path": path.encode(),
               "root_path": "", "query_string": b"", "headers": [],
               "client": ("203.0.113.1", 1), "server": ("api.test", 443)},
              receive, send)  # type: ignore[arg-type]

    # Not a success either: a proxy or the provider must never read it as received.
    assert sent[0]["status"] == CLIENT_CLOSED_REQUEST
