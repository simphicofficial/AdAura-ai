"""A stand-in for Resend's API that follows its documented rules for keys (24-hour memory left
out): the same key and body return the first answer, a changed body is refused with 409."""

import json

import httpx

from adaura.adapters.email.resend import ResendSender

KEY = "re_unit"
SENDER = "AdAura <notifications@updates.adaura.test>"


class FakeResend:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.accepted: dict[str, tuple[bytes, str]] = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        key = request.headers["Idempotency-Key"]
        body, message_id = self.accepted.setdefault(
            key, (request.content, f"id-{len(self.accepted) + 1}"))
        if body != request.content:
            return failure(409, "invalid_idempotent_request")
        return httpx.Response(200, json={"id": message_id})

    @property
    def body(self) -> dict[str, object]:
        return dict(json.loads(self.requests[-1].content))


def failure(status: int, name: str, message: str = "",
            headers: dict[str, str] | None = None) -> httpx.Response:
    return httpx.Response(status, headers=headers,
                          json={"statusCode": status, "name": name, "message": message})


def resend(handler) -> ResendSender:  # type: ignore[no-untyped-def]
    return ResendSender(KEY, SENDER, transport=httpx.MockTransport(handler))
