import asyncio
from collections.abc import Iterable

import httpcore
import pytest

from adaura.adapters.public_web import (
    MAX_BYTES,
    PublicOnlyBackend,
    PublicWebFetcher,
)
from adaura.domain.brand.references import FailureReason

PUBLIC_IP = "93.184.215.14"
PAGE = b"<html><head><title>Noor</title></head><body><p>Lawn suits</p></body></html>"


def response(
    status: int = 200,
    body: bytes = PAGE,
    content_type: str = "text/html; charset=utf-8",
    extra: Iterable[str] = (),
) -> bytes:
    reason = {200: "OK", 301: "Moved", 302: "Found", 403: "Forbidden", 404: "Not Found",
              500: "Server Error"}[status]
    headers = [f"Content-Type: {content_type}", f"Content-Length: {len(body)}",
               "Connection: close", *extra]
    return (f"HTTP/1.1 {status} {reason}\r\n" + "\r\n".join(headers) + "\r\n\r\n").encode() + body


NO_ROBOTS = response(404, b"", "text/plain")


class Scripted(httpcore.AsyncNetworkBackend):
    """One scripted response per connection, in order. Records what was connected to."""

    def __init__(self, *responses: bytes) -> None:
        self.responses = list(responses)
        self.connected: list[str] = []

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,  # noqa: ASYNC109
        local_address: str | None = None,
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        self.connected.append(host)
        return httpcore.AsyncMockStream([self.responses.pop(0)])

    async def sleep(self, seconds: float) -> None:
        pass


def resolver(table: dict[str, list[str]]):  # type: ignore[no-untyped-def]
    async def resolve(host: str, port: int) -> list[str]:
        if host not in table:
            raise OSError("name not known")
        return table[host]

    return resolve


def fetcher(scripted: Scripted, table: dict[str, list[str]] | None = None) -> PublicWebFetcher:
    names = table or {"example.com": [PUBLIC_IP], "www.example.com": [PUBLIC_IP]}
    return PublicWebFetcher(PublicOnlyBackend(scripted, resolver(names)))


def fetch(f: PublicWebFetcher, url: str = "https://example.com/"):  # type: ignore[no-untyped-def]
    return asyncio.run(f.fetch(url))


def test_a_public_page_is_read_and_connected_by_its_checked_address() -> None:
    scripted = Scripted(NO_ROBOTS, response())
    outcome = fetch(fetcher(scripted))
    assert outcome.ok and outcome.title == "Noor" and outcome.text == "Lawn suits"
    assert outcome.final_url == "https://example.com/"
    assert len(outcome.content_sha256 or "") == 64
    assert scripted.connected == [PUBLIC_IP, PUBLIC_IP]


def test_a_host_that_resolves_to_a_private_address_is_never_connected() -> None:
    scripted = Scripted(NO_ROBOTS, response())
    outcome = fetch(fetcher(scripted, {"example.com": ["10.0.0.7"]}))
    assert outcome.failure is FailureReason.BLOCKED_ADDRESS
    assert scripted.connected == []


def test_mixed_answers_connect_only_to_the_public_address() -> None:
    scripted = Scripted(NO_ROBOTS, response())
    outcome = fetch(fetcher(scripted, {"example.com": ["127.0.0.1", PUBLIC_IP]}))
    assert outcome.ok
    assert set(scripted.connected) == {PUBLIC_IP}


def test_a_redirect_to_a_private_address_is_blocked() -> None:
    scripted = Scripted(NO_ROBOTS, response(302, b"", extra=["Location: http://169.254.169.254/"]))
    assert fetch(fetcher(scripted)).failure is FailureReason.BLOCKED_ADDRESS


def test_a_public_redirect_is_followed() -> None:
    scripted = Scripted(
        NO_ROBOTS, response(301, b"", extra=["Location: https://www.example.com/shop"]), response()
    )
    outcome = fetch(fetcher(scripted))
    assert outcome.ok and outcome.final_url == "https://www.example.com/shop"


def test_too_many_redirects_fail() -> None:
    hop = response(302, b"", extra=["Location: /again"])
    scripted = Scripted(NO_ROBOTS, hop, hop, hop, hop, hop)
    assert fetch(fetcher(scripted)).failure is FailureReason.HTTP_ERROR


def test_robots_disallow_is_honoured() -> None:
    robots = response(200, b"User-agent: *\nDisallow: /\n", "text/plain")
    scripted = Scripted(robots, response())
    assert fetch(fetcher(scripted)).failure is FailureReason.ROBOTS_DISALLOWED
    assert len(scripted.connected) == 1


def test_non_html_is_refused() -> None:
    scripted = Scripted(NO_ROBOTS, response(content_type="application/pdf", body=b"%PDF"))
    assert fetch(fetcher(scripted)).failure is FailureReason.NOT_HTML


def test_an_oversized_page_is_refused() -> None:
    big = response(body=b"x" * (MAX_BYTES + 1))
    assert fetch(fetcher(Scripted(NO_ROBOTS, big))).failure is FailureReason.TOO_LARGE


def test_an_error_status_is_recorded() -> None:
    assert fetch(fetcher(Scripted(NO_ROBOTS, response(500)))).failure is FailureReason.HTTP_ERROR


def test_an_unknown_host_is_unreachable() -> None:
    outcome = fetch(fetcher(Scripted(), {}), "https://nowhere.example.org/")
    assert outcome.failure is FailureReason.UNREACHABLE


def test_a_slow_site_times_out(monkeypatch: pytest.MonkeyPatch) -> None:
    class Slow(Scripted):
        async def connect_tcp(self, *args, **kwargs):  # type: ignore[no-untyped-def]
            await asyncio.sleep(1)
            raise AssertionError("unreachable")

    monkeypatch.setattr("adaura.adapters.public_web.TOTAL_SECONDS", 0.05)
    assert fetch(fetcher(Slow())).failure is FailureReason.TIMEOUT
