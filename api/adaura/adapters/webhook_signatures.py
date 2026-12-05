"""Provider webhook signature checks. Routes call these before trusting any payload byte."""

from collections.abc import Mapping

from svix.webhooks import Webhook, WebhookVerificationError


class SignatureInvalid(Exception):
    pass


def verify_clerk(secret: str, body: bytes, headers: Mapping[str, str]) -> None:
    """Clerk signs with Svix: HMAC over id, timestamp and raw body, with a timestamp tolerance
    that rejects replays outside the window."""
    try:
        Webhook(secret).verify(body, dict(headers))
    except WebhookVerificationError as error:
        raise SignatureInvalid("clerk") from error
