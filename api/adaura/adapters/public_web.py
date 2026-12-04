"""Bounded retrieval of one public web page (FR-022, FR-023).

Every connection goes through ``PublicOnlyBackend``, which resolves the host itself and
connects only to globally routable addresses. TLS still verifies the original host name.
Because the checked address is the one connected to, a DNS answer that changes after the
save cannot redirect the worker to a private network.
"""

import asyncio
import hashlib
import ipaddress
import socket
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from typing import Protocol
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

import httpcore

from adaura.adapters.html_text import extract_text
from adaura.domain.brand.references import (
    FailureReason,
    InvalidReferenceUrl,
    is_public_address,
    normalize_reference_url,
)

FETCHER_VERSION = "public-web/1"
USER_AGENT = "AdAuraBot/0.1 (brand context reader)"
MAX_BYTES = 2 * 1024 * 1024
MAX_ROBOTS_BYTES = 512 * 1024
MAX_REDIRECTS = 3
TOTAL_SECONDS = 10.0
STEP_TIMEOUTS = {"connect": 5.0, "read": 5.0, "write": 5.0, "pool": 5.0}
HTML_TYPES = ("text/html", "application/xhtml+xml")

Resolver = Callable[[str, int], Awaitable[list[str]]]


class BlockedAddress(Exception):
    """The host resolved to no public address."""


async def system_resolver(host: str, port: int) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(
        host, port, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP
    )
    return [str(info[4][0]) for info in infos]


class PublicOnlyBackend(httpcore.AsyncNetworkBackend):
    def __init__(
        self,
        inner: httpcore.AsyncNetworkBackend | None = None,
        resolver: Resolver = system_resolver,
    ) -> None:
        self._inner = inner or httpcore.AnyIOBackend()
        self._resolve = resolver

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,  # noqa: ASYNC109 -- httpcore's interface
        local_address: str | None = None,
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        try:
            candidates = [ipaddress.ip_address(host)]
        except ValueError:
            candidates = [ipaddress.ip_address(item) for item in await self._resolve(host, port)]
        public = [address for address in candidates if is_public_address(address)]
        if not public:
            raise BlockedAddress(host)
        return await self._inner.connect_tcp(
            str(public[0]), port, timeout, local_address, socket_options
        )

    async def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,  # noqa: ASYNC109 -- httpcore's interface
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        raise BlockedAddress(path)

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


@dataclass(frozen=True)
class FetchOutcome:
    url: str
    final_url: str | None = None
    title: str | None = None
    text: str | None = None
    content_sha256: str | None = None
    failure: FailureReason | None = None

    @property
    def ok(self) -> bool:
        return self.failure is None and self.text is not None


class PageFetcher(Protocol):
    async def fetch(self, url: str) -> FetchOutcome: ...


class _Failed(Exception):
    def __init__(self, reason: FailureReason) -> None:
        super().__init__(reason.value)
        self.reason = reason


def _header(headers: list[tuple[bytes, bytes]], name: bytes) -> str | None:
    for key, value in headers:
        if key.lower() == name:
            return value.decode("latin-1")
    return None


def _charset(content_type: str) -> str:
    for part in content_type.split(";")[1:]:
        key, _, value = part.strip().partition("=")
        if key.lower() == "charset" and value:
            return value.strip("\"'")
    return "utf-8"


class PublicWebFetcher:
    def __init__(self, backend: httpcore.AsyncNetworkBackend | None = None) -> None:
        self._backend = backend or PublicOnlyBackend()

    async def fetch(self, url: str) -> FetchOutcome:
        try:
            async with asyncio.timeout(TOTAL_SECONDS):
                return await self._fetch(url)
        except TimeoutError:
            return FetchOutcome(url, failure=FailureReason.TIMEOUT)
        except _Failed as failed:
            return FetchOutcome(url, failure=failed.reason)

    async def _fetch(self, url: str) -> FetchOutcome:
        async with httpcore.AsyncConnectionPool(
            network_backend=self._backend, max_connections=2, retries=0
        ) as pool:
            if not await self._robots_allow(pool, url):
                raise _Failed(FailureReason.ROBOTS_DISALLOWED)
            current = url
            for _ in range(MAX_REDIRECTS + 1):
                status, headers, body = await self._get(pool, current, MAX_BYTES)
                if status in (301, 302, 303, 307, 308):
                    location = _header(headers, b"location")
                    if not location:
                        raise _Failed(FailureReason.HTTP_ERROR)
                    try:
                        current = normalize_reference_url(urljoin(current, location))
                    except InvalidReferenceUrl as error:
                        raise _Failed(FailureReason.BLOCKED_ADDRESS) from error
                    continue
                if status >= 400:
                    raise _Failed(FailureReason.HTTP_ERROR)
                content_type = _header(headers, b"content-type") or ""
                if content_type.split(";")[0].strip().lower() not in HTML_TYPES:
                    raise _Failed(FailureReason.NOT_HTML)
                try:
                    html = body.decode(_charset(content_type), errors="replace")
                except LookupError:
                    html = body.decode("utf-8", errors="replace")
                page = extract_text(html)
                if not page.text:
                    raise _Failed(FailureReason.NOT_HTML)
                return FetchOutcome(
                    url,
                    final_url=current,
                    title=page.title,
                    text=page.text,
                    content_sha256=hashlib.sha256(page.text.encode("utf-8")).hexdigest(),
                )
            raise _Failed(FailureReason.HTTP_ERROR)

    async def _get(
        self, pool: httpcore.AsyncConnectionPool, url: str, limit: int
    ) -> tuple[int, list[tuple[bytes, bytes]], bytes]:
        try:
            async with pool.stream(
                "GET",
                url,
                headers=[
                    (b"User-Agent", USER_AGENT.encode()),
                    (b"Accept", b"text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"),
                    (b"Accept-Encoding", b"identity"),
                ],
                extensions={"timeout": STEP_TIMEOUTS},
            ) as response:
                declared = _header(response.headers, b"content-length")
                if declared and declared.isdigit() and int(declared) > limit:
                    raise _Failed(FailureReason.TOO_LARGE)
                chunks: list[bytes] = []
                size = 0
                async for chunk in response.aiter_stream():
                    size += len(chunk)
                    if size > limit:
                        raise _Failed(FailureReason.TOO_LARGE)
                    chunks.append(chunk)
                return response.status, response.headers, b"".join(chunks)
        except _Failed:
            raise
        except BlockedAddress as error:
            raise _Failed(FailureReason.BLOCKED_ADDRESS) from error
        except httpcore.TimeoutException as error:
            raise _Failed(FailureReason.TIMEOUT) from error
        except (httpcore.ConnectError, httpcore.NetworkError, OSError) as error:
            raise _Failed(FailureReason.UNREACHABLE) from error
        except httpcore.ProtocolError as error:
            raise _Failed(FailureReason.HTTP_ERROR) from error

    async def _robots_allow(self, pool: httpcore.AsyncConnectionPool, url: str) -> bool:
        parts = urlsplit(url)
        robots_url = f"{parts.scheme}://{parts.netloc}/robots.txt"
        try:
            status, _, body = await self._get(pool, robots_url, MAX_ROBOTS_BYTES)
        except _Failed as failed:
            if failed.reason in (FailureReason.BLOCKED_ADDRESS, FailureReason.UNREACHABLE,
                                 FailureReason.TIMEOUT):
                raise
            return True  # An unreadable robots.txt imposes no rule.
        if status in (401, 403):
            return False  # robots.txt convention: an access-controlled file disallows all.
        if status >= 300:
            return True
        parser = RobotFileParser()
        parser.parse(body.decode("utf-8", errors="replace").splitlines())
        return parser.can_fetch(USER_AGENT, url)
