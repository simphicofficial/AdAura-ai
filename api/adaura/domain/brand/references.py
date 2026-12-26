"""Competitor references: up to three public websites per business (FR-021 to FR-023). Pure.

A reference is planning context, never a prerequisite: a failed retrieval is a recorded
outcome and campaigns proceed without it.
"""

import ipaddress
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Literal
from urllib.parse import urlsplit, urlunsplit
from uuid import UUID

from adaura.domain.identity.roles import Capability, MemberRole, can

MAX_REFERENCES = 3
MAX_URL_LENGTH = 2048
# Less readable text than this tells the planner nothing: a country picker or an empty shell.
# In the D57 trial such pages gave 149 and 206 characters, and useful ones 1,217 or more.
MIN_TEXT = 300


class ReferenceStatus(StrEnum):
    PENDING = "pending"
    READY = "ready"
    FAILED = "failed"


class FailureReason(StrEnum):
    TIMEOUT = "timeout"
    UNREACHABLE = "unreachable"
    BLOCKED_ADDRESS = "blocked_address"
    ROBOTS_DISALLOWED = "robots_disallowed"
    NOT_HTML = "not_html"
    # Not produced since public-web/2, which reads the start of a large page. Older rows hold it.
    TOO_LARGE = "too_large"
    TOO_LITTLE_TEXT = "too_little_text"
    HTTP_ERROR = "http_error"


FAILURE_MESSAGES: dict[FailureReason, str] = {
    FailureReason.TIMEOUT: "The website took too long to respond.",
    FailureReason.UNREACHABLE: "The website could not be reached.",
    FailureReason.BLOCKED_ADDRESS: "The website points to an address that is not public.",
    FailureReason.ROBOTS_DISALLOWED: "The website asks automated readers not to read this page.",
    FailureReason.NOT_HTML: "The address is not a web page.",
    FailureReason.TOO_LARGE: "The page is too large to read.",
    FailureReason.TOO_LITTLE_TEXT: "This page has very little text to read. Add a more specific "
                                   "link, such as a collection page or the shop for your country.",
    FailureReason.HTTP_ERROR: "The website returned an error.",
}

RefusalCode = Literal["forbidden", "too_many", "invalid_url", "not_retryable", "not_found"]


class ReferenceRefused(Exception):
    def __init__(self, code: RefusalCode, index: int | None = None) -> None:
        super().__init__(code)
        self.code: RefusalCode = code
        self.index = index


class InvalidReferenceUrl(ValueError):
    """Raised by ``normalize_reference_url`` with a short reason."""


_BLOCKED_NAMES = ("localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback")
_BLOCKED_SUFFIXES = (".localhost", ".local", ".internal", ".lan", ".home.arpa")


def is_public_address(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """True only for globally routable unicast addresses."""
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        address = address.ipv4_mapped
    return address.is_global and not address.is_multicast


def normalize_reference_url(raw: str) -> str:
    """Canonical public http(s) URL, or ``InvalidReferenceUrl``.

    This is the first of two checks: host names are resolved and checked again when the
    fetcher connects, which also covers DNS answers that change between save and fetch.
    """
    text = raw.strip()
    if not text or len(text) > MAX_URL_LENGTH:
        raise InvalidReferenceUrl("Enter a website address up to 2,048 characters.")
    if "://" not in text:
        text = f"https://{text}"
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError as error:
        raise InvalidReferenceUrl("Enter a valid website address.") from error
    if parts.scheme.lower() not in ("http", "https"):
        raise InvalidReferenceUrl("Use an http or https website address.")
    if parts.username or parts.password:
        raise InvalidReferenceUrl("Remove the user name or password from the address.")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise InvalidReferenceUrl("Enter a valid website address.")
    if port not in (None, 80, 443):
        raise InvalidReferenceUrl("Use a website on the standard port.")
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        if not is_public_address(literal):
            raise InvalidReferenceUrl("Use a public website address.")
    elif host in _BLOCKED_NAMES or host.endswith(_BLOCKED_SUFFIXES) or "." not in host:
        raise InvalidReferenceUrl("Use a public website address.")
    try:
        host.encode("idna")
    except UnicodeError as error:
        raise InvalidReferenceUrl("Enter a valid website address.") from error

    scheme = parts.scheme.lower()
    default_port = {"http": 80, "https": 443}[scheme]
    shown_host = f"[{host}]" if isinstance(literal, ipaddress.IPv6Address) else host
    netloc = shown_host if port in (None, default_port) else f"{shown_host}:{port}"
    normalized = urlunsplit((scheme, netloc, parts.path or "/", parts.query, ""))
    if len(normalized) > MAX_URL_LENGTH:
        raise InvalidReferenceUrl("Enter a website address up to 2,048 characters.")
    return normalized


@dataclass(frozen=True)
class ReferenceSite:
    id: UUID
    url: str
    position: int
    status: ReferenceStatus
    failure_reason: FailureReason | None
    retrieved_at: datetime | None
    last_job_id: UUID | None
    excerpt: str | None = None


@dataclass(frozen=True)
class ReferencePlan:
    """The next current set: kept rows stay, removed rows close, added URLs get retrieved."""

    keep: list[ReferenceSite]
    remove: list[ReferenceSite]
    add: list[tuple[int, str]]


def plan_reference_set(
    current: list[ReferenceSite], requested: list[str], role: MemberRole
) -> ReferencePlan:
    if not can(role, Capability.EDIT_BRAND_AND_DRAFTS):
        raise ReferenceRefused("forbidden")
    urls: list[str] = []
    for index, raw in enumerate(requested):
        try:
            url = normalize_reference_url(raw)
        except InvalidReferenceUrl as error:
            raise ReferenceRefused("invalid_url", index) from error
        if url not in urls:
            urls.append(url)
    if len(urls) > MAX_REFERENCES:
        raise ReferenceRefused("too_many")

    by_url = {site.url: site for site in current}
    keep = [by_url[url] for url in urls if url in by_url]
    remove = [site for site in current if site.url not in urls]
    taken = {site.position for site in keep}
    free = [position for position in range(1, MAX_REFERENCES + 1) if position not in taken]
    add = [(free.pop(0), url) for url in urls if url not in by_url]
    return ReferencePlan(keep=keep, remove=remove, add=add)


def check_retry(site: ReferenceSite | None, role: MemberRole) -> ReferenceSite:
    if not can(role, Capability.EDIT_BRAND_AND_DRAFTS):
        raise ReferenceRefused("forbidden")
    if site is None:
        raise ReferenceRefused("not_found")
    if site.status is not ReferenceStatus.FAILED:
        raise ReferenceRefused("not_retryable")
    return site
