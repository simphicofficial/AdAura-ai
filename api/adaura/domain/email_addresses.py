"""Which addresses AdAura may write to, and how one is remembered without keeping it (D56)."""

from hashlib import sha256

# Names that never have a mailbox (RFC 2606 and RFC 6761). Writing to one always bounces, and
# bounces make other people's emails land in spam.
_RESERVED = ("test", "example", "invalid", "localhost", "example.com", "example.net",
             "example.org")


def can_receive(address: str | None) -> bool:
    """False for no address, a reserved name and Clerk's ``+clerk_test`` sign-ins."""
    if not address or "@" not in address:
        return False
    mailbox, _, domain = address.strip().lower().rpartition("@")
    if not mailbox or "+clerk_test" in mailbox:
        return False
    return not any(domain == name or domain.endswith(f".{name}") for name in _RESERVED)


def address_hash(address: str) -> str:
    """The stored form of an address: enough to recognise it again, not to read it. Someone who
    already knows an address can still check for it, so the table is closed to both roles."""
    return sha256(address.strip().lower().encode()).hexdigest()
