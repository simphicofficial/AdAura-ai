"""Resend's delivery reports in AdAura's own words (D56). Pure translation: the route checks the
signature first, and ``email_deliveries.py`` applies the result.

A report names our email through the ``reference`` tag we sent, not only through Resend's ID,
because it can arrive before the worker has saved that ID. Resend documents ``tags`` as an array
when sending and as an object in its events; both are read. A bounce is final only when its type
is "Permanent": a full mailbox may accept the next email.
"""

from typing import Any, Literal
from uuid import UUID

from adaura.adapters.email_deliveries import Report

Outcome = Literal["delivered", "bounced", "complained", "failed"]
_OUTCOMES: dict[str, Outcome] = {
    "email.delivered": "delivered",
    "email.bounced": "bounced",
    "email.suppressed": "bounced",
    "email.complained": "complained",
    "email.failed": "failed",
}


def to_report(event: dict[str, Any]) -> Report | None:
    """None for an event AdAura does not act on, or about an email it did not write. Raises
    ``ValueError``, ``KeyError`` or ``TypeError`` for a malformed event."""
    kind = str(event["type"])
    outcome = _OUTCOMES.get(kind)
    if outcome is None:
        return None
    data = dict(event["data"])
    reference = _tag(data.get("tags"), "reference")
    if reference is None:
        return None
    to = data["to"]
    address = next(iter(to), None) if isinstance(to, list) else to
    if not isinstance(address, str) or not address:
        raise ValueError("to")
    permanent = kind == "email.suppressed" or (
        kind == "email.bounced" and str(dict(data.get("bounce") or {}).get("type")) == "Permanent")
    return Report(UUID(reference), str(data["email_id"]), outcome, permanent, address)


def _tag(tags: Any, name: str) -> str | None:
    if isinstance(tags, list):
        tags = {tag.get("name"): tag.get("value") for tag in tags if isinstance(tag, dict)}
    value = tags.get(name) if isinstance(tags, dict) else None
    return value if isinstance(value, str) and value else None
