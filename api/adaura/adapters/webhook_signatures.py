"""Provider webhook signature checks. Routes call these before trusting any payload byte."""

import hashlib
import hmac
import time
from collections.abc import Mapping

from svix.webhooks import Webhook, WebhookVerificationError

# Paddle's SDKs allow 5 s. A scaled-to-zero API takes 10-20 s to start, so the window is wider;
# a replay inside it is still stopped by the inbox's unique event ID.
PADDLE_TOLERANCE_SECONDS = 300


class SignatureInvalid(Exception):
    pass


def verify_svix(secret: str, body: bytes, headers: Mapping[str, str], source: str) -> None:
    """Clerk and Resend sign with Svix: HMAC over id, timestamp and raw body, with a timestamp
    tolerance that rejects replays outside the window."""
    try:
        Webhook(secret).verify(body, dict(headers))
    except WebhookVerificationError as error:
        raise SignatureInvalid(source) from error


def verify_paddle(secret: str, body: bytes, header: str | None,
                  now: float | None = None) -> None:
    """Paddle signs ``ts:raw_body`` with HMAC-SHA256 in ``Paddle-Signature: ts=..;h1=..``.
    During a secret rotation the header carries several ``h1`` values; any match passes."""
    if not header:
        raise SignatureInvalid("paddle")
    stamp: str | None = None
    signatures: list[str] = []
    for part in header.split(";"):
        key, _, value = part.strip().partition("=")
        if key == "ts":
            stamp = value
        elif key == "h1" and value:
            signatures.append(value)
    if not stamp or not stamp.isdigit() or not signatures:
        raise SignatureInvalid("paddle")
    current = time.time() if now is None else now
    if abs(current - int(stamp)) > PADDLE_TOLERANCE_SECONDS:
        raise SignatureInvalid("paddle")
    expected = hmac.new(secret.encode(), stamp.encode() + b":" + body, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(expected, given) for given in signatures):
        raise SignatureInvalid("paddle")
