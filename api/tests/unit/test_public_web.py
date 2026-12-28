import asyncio
from collections.abc import Iterable

import httpcore
import pytest

from adaura.adapters.public_web import (
    MAX_BYTES,
    MAX_ROBOTS_BYTES,
    MAX_ROBOTS_REDIRECTS,
    PublicOnlyBackend,
    PublicWebFetcher,
)
from adaura.domain.brand.references import FailureReason

PUBLIC_IP = "93.184.215.14"
TEXT = " ".join(["Lawn suits"] * 40)  # comfortably more than MIN_TEXT
PAGE = f"<html><head><title>Noor</title></head><body><p>{TEXT}</p></body></html>".encode()


def response(
    status: int = 200,
    body: bytes = PAGE,
    content_type: str = "text/html; charset=utf-8",
    extra: Iterable[str] = (),
) -> bytes:
    reason = {200: "OK", 301: "Moved", 302: "Found", 403: "Forbidden", 404: "Not Found",
              429: "Too Many Requests", 500: "Server Error", 503: "Unavailable"}[status]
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
    assert outcome.ok and outcome.title == "Noor" and outcome.text == TEXT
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


SHOP_MOVED = response(301, b"", extra=["Location: https://www.example.com/shop"])


def test_a_public_redirect_is_followed() -> None:
    scripted = Scripted(NO_ROBOTS, SHOP_MOVED, NO_ROBOTS, response())
    outcome = fetch(fetcher(scripted))
    assert outcome.ok and outcome.final_url == "https://www.example.com/shop"


def test_too_many_redirects_fail() -> None:
    hop = response(302, b"", extra=["Location: /again"])
    scripted = Scripted(NO_ROBOTS, hop, hop, hop, hop, hop)
    assert fetch(fetcher(scripted)).failure is FailureReason.HTTP_ERROR


DISALLOW = response(200, b"User-agent: *\nDisallow: /\n", "text/plain")
ROBOTS_MOVED = response(301, b"", extra=["Location: https://www.example.com/robots.txt"])


@pytest.mark.parametrize("answers", [
    (DISALLOW,),
    (ROBOTS_MOVED, DISALLOW),
    (*[ROBOTS_MOVED] * MAX_ROBOTS_REDIRECTS, DISALLOW),
    (response(403, b"", "text/plain"),),
], ids=["direct", "after a redirect", "after the last redirect", "access controlled"])
def test_robots_disallow_is_honoured(answers: tuple[bytes, ...]) -> None:
    scripted = Scripted(*answers, response())
    assert fetch(fetcher(scripted)).failure is FailureReason.ROBOTS_DISALLOWED
    assert len(scripted.connected) == len(answers)


def test_the_rules_of_a_second_site_are_read_before_its_page() -> None:
    scripted = Scripted(NO_ROBOTS, SHOP_MOVED, DISALLOW, response())
    assert fetch(fetcher(scripted)).failure is FailureReason.ROBOTS_DISALLOWED
    assert len(scripted.connected) == 3  # the page itself was never asked for


def test_the_rules_also_cover_the_page_a_redirect_leads_to() -> None:
    private = response(200, b"User-agent: *\nDisallow: /private\n", "text/plain")
    moved = response(302, b"", extra=["Location: /private/page"])
    scripted = Scripted(private, moved, response())
    assert fetch(fetcher(scripted)).failure is FailureReason.ROBOTS_DISALLOWED
    assert len(scripted.connected) == 2


def test_rules_found_through_a_redirect_are_not_read_twice() -> None:
    # The usual move from example.com to www.example.com costs no request more than before.
    scripted = Scripted(ROBOTS_MOVED, NO_ROBOTS, SHOP_MOVED, response())
    assert fetch(fetcher(scripted)).ok
    assert len(scripted.connected) == 4


@pytest.mark.parametrize("status", [429, 500, 503])
def test_a_page_is_not_read_while_robots_cannot_be_served(status: int) -> None:
    scripted = Scripted(response(status, b"", "text/plain"), response())
    assert fetch(fetcher(scripted)).failure is FailureReason.HTTP_ERROR
    assert len(scripted.connected) == 1


def test_robots_that_redirects_without_end_imposes_no_rule() -> None:
    scripted = Scripted(*[ROBOTS_MOVED] * (MAX_ROBOTS_REDIRECTS + 1), response())
    assert fetch(fetcher(scripted)).ok


def test_robots_that_redirects_to_a_private_address_is_blocked() -> None:
    moved = response(301, b"", extra=["Location: http://169.254.169.254/robots.txt"])
    scripted = Scripted(moved, response())
    assert fetch(fetcher(scripted)).failure is FailureReason.BLOCKED_ADDRESS
    assert scripted.connected == [PUBLIC_IP]


def test_a_long_robots_file_still_applies_its_first_rules() -> None:
    robots = b"User-agent: *\nDisallow: /\n" + b"# filler\n" * (MAX_ROBOTS_BYTES // 9 + 1)
    scripted = Scripted(response(200, robots, "text/plain"), response())
    assert fetch(fetcher(scripted)).failure is FailureReason.ROBOTS_DISALLOWED


def test_non_html_is_refused() -> None:
    scripted = Scripted(NO_ROBOTS, response(content_type="application/pdf", body=b"%PDF"))
    assert fetch(fetcher(scripted)).failure is FailureReason.NOT_HTML


def test_an_oversized_page_is_read_up_to_the_limit() -> None:
    big = response(body=PAGE + b"<p>" + b"x" * MAX_BYTES + b"</p><p>past the limit</p>")
    outcome = fetch(fetcher(Scripted(NO_ROBOTS, big)))
    assert outcome.ok and (outcome.text or "").startswith(TEXT)
    assert "past the limit" not in (outcome.text or "")


def test_a_page_with_very_little_text_asks_for_a_better_link() -> None:
    picker = response(body=b"<title>Noor</title><p>Select your country</p><p>Pakistan</p>")
    assert fetch(fetcher(Scripted(NO_ROBOTS, picker))).failure is FailureReason.TOO_LITTLE_TEXT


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
