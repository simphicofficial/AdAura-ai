"""Web addresses that members type: competitor pages (FR-021) and the page an ad opens (FR-055).
Pure: it reads the text and looks nothing up.
"""

import ipaddress
from urllib.parse import urlsplit, urlunsplit

MAX_URL_LENGTH = 2048


class InvalidWebAddress(ValueError):
    """Raised by ``public_web_address`` with a short reason."""


_BLOCKED_NAMES = ("localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback")
_BLOCKED_SUFFIXES = (".localhost", ".local", ".internal", ".lan", ".home.arpa")


def is_public_address(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """True only for globally routable unicast addresses."""
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        address = address.ipv4_mapped
    return address.is_global and not address.is_multicast


def public_web_address(raw: str) -> str:
    """Canonical public http(s) address, or ``InvalidWebAddress``. A missing scheme is https."""
    text = raw.strip()
    if not text or len(text) > MAX_URL_LENGTH:
        raise InvalidWebAddress("Enter a website address up to 2,048 characters.")
    if "://" not in text:
        text = f"https://{text}"
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError as error:
        raise InvalidWebAddress("Enter a valid website address.") from error
    if parts.scheme.lower() not in ("http", "https"):
        raise InvalidWebAddress("Use an http or https website address.")
    if parts.username or parts.password:
        raise InvalidWebAddress("Remove the user name or password from the address.")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise InvalidWebAddress("Enter a valid website address.")
    if port not in (None, 80, 443):
        raise InvalidWebAddress("Use a website on the standard port.")
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        if not is_public_address(literal):
            raise InvalidWebAddress("Use a public website address.")
    elif host in _BLOCKED_NAMES or host.endswith(_BLOCKED_SUFFIXES) or "." not in host:
        raise InvalidWebAddress("Use a public website address.")
    try:
        host.encode("idna")
    except UnicodeError as error:
        raise InvalidWebAddress("Enter a valid website address.") from error

    scheme = parts.scheme.lower()
    default_port = {"http": 80, "https": 443}[scheme]
    shown_host = f"[{host}]" if isinstance(literal, ipaddress.IPv6Address) else host
    netloc = shown_host if port in (None, default_port) else f"{shown_host}:{port}"
    normalized = urlunsplit((scheme, netloc, parts.path or "/", parts.query, parts.fragment))
    if len(normalized) > MAX_URL_LENGTH:
        raise InvalidWebAddress("Enter a website address up to 2,048 characters.")
    return normalized
