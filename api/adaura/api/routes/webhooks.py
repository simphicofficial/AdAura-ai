"""Signed provider webhooks. Clerk keeps the identity mirror current (FR-001 to FR-005);
Paddle keeps subscriptions and credits current (FR-130, FR-137); Resend reports what became of
an email (D56)."""

import json
import logging
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Request, Response

from adaura.adapters.billing_events import PaddleInbox
from adaura.adapters.clerk_inbox import ClerkInbox, ProjectionIncomplete
from adaura.adapters.email.resend_events import to_report
from adaura.adapters.email_deliveries import EmailStore
from adaura.adapters.webhook_signatures import SignatureInvalid, verify_paddle, verify_svix
from adaura.api.errors import ApiError
from adaura.domain.identity.clerk_events import to_projection

logger = logging.getLogger("adaura.identity")
email_log = logging.getLogger("adaura.email")

router = APIRouter(prefix="/v1/webhooks", tags=["webhooks"])
PADDLE_EVENT_PREFIXES = ("evt_", "ntfsimevt_")


@router.post("/clerk", status_code=204, response_class=Response)
async def receive_clerk_webhook(request: Request) -> Response:
    secret: str | None = getattr(request.app.state, "clerk_webhook_secret", None)
    inbox: ClerkInbox | None = getattr(request.app.state, "clerk_inbox", None)
    if not secret or inbox is None:
        raise ApiError(503, "webhooks_unavailable", "Webhooks are not configured.")

    body = await request.body()
    try:
        verify_svix(secret, body, request.headers, "clerk")
        event: dict[str, Any] = json.loads(body)
        event_id = request.headers["svix-id"]
        occurred_at = datetime.fromtimestamp(int(event["timestamp"]) / 1000, tz=UTC)
        calls = to_projection(event)
    except (SignatureInvalid, ValueError, KeyError, TypeError) as error:
        raise ApiError(400, "signature_invalid", "The webhook could not be verified.") from error

    try:
        await inbox.receive(event_id, str(event.get("type", "")), occurred_at, event, calls)
    except ProjectionIncomplete as error:
        logger.warning("projection_incomplete clerk_membership_id=%s", error)
        raise ApiError(
            500, "projection_incomplete", "The membership could not be recorded yet."
        ) from error
    return Response(status_code=204)


@router.post("/paddle", status_code=200, response_class=Response)
async def receive_paddle_webhook(request: Request) -> Response:
    """Verify the raw body, save the event and queue its processing, then answer 200 (FR-137).
    Nothing is parsed or trusted before the signature check; nothing is granted here."""
    secret: str | None = getattr(request.app.state, "paddle_webhook_secret", None)
    inbox: PaddleInbox | None = getattr(request.app.state, "paddle_inbox", None)
    if not secret or inbox is None:
        raise ApiError(503, "webhooks_unavailable", "Webhooks are not configured.")

    body = await request.body()
    try:
        verify_paddle(secret, body, request.headers.get("paddle-signature"))
    except SignatureInvalid as error:
        raise ApiError(400, "signature_invalid", "The webhook could not be verified.") from error
    try:
        event: dict[str, Any] = json.loads(body)
        event_id = str(event["event_id"])
        # Real events are evt_…; sandbox simulations (used for acceptance checks) are ntfsimevt_….
        if not event_id.startswith(PADDLE_EVENT_PREFIXES) or len(event_id) > 64:
            raise ValueError("event_id")
        occurred_at = datetime.fromisoformat(str(event["occurred_at"]))
    except (ValueError, KeyError, TypeError) as error:
        logger.warning("paddle_event_invalid error=%s", type(error).__name__)
        raise ApiError(400, "event_invalid", "The webhook is signed but malformed.") from error

    is_new = await inbox.receive(event_id, str(event.get("event_type", "")), occurred_at, event)
    if not is_new:
        logger.info("paddle_event_repeat event_id=%s", event_id)
    return Response(status_code=200)


@router.post("/resend", status_code=200, response_class=Response)
async def receive_resend_webhook(request: Request) -> Response:
    """Apply one signed delivery report. Reports only move an email forward, so a repeated one
    changes nothing and needs no inbox; the payload holds an address and is not kept."""
    secret: str | None = getattr(request.app.state, "resend_webhook_secret", None)
    emails: EmailStore | None = getattr(request.app.state, "emails", None)
    if not secret or emails is None:
        raise ApiError(503, "webhooks_unavailable", "Webhooks are not configured.")

    body = await request.body()
    try:
        verify_svix(secret, body, request.headers, "resend")
    except SignatureInvalid as error:
        raise ApiError(400, "signature_invalid", "The webhook could not be verified.") from error
    try:
        report = to_report(json.loads(body))
    except (ValueError, KeyError, TypeError) as error:
        email_log.warning("resend_event_invalid error=%s", type(error).__name__)
        raise ApiError(400, "event_invalid", "The webhook is signed but malformed.") from error
    if report is None:
        return Response(status_code=200)
    known = await emails.report(report)
    # Not ours is normal: a check's own email, or one from another installation.
    level = logging.WARNING if known and report.outcome != "delivered" else logging.INFO
    email_log.log(level, "email_report outcome=%s delivery=%s permanent=%s known=%s",
                  report.outcome, report.delivery_id, report.permanent, known)
    return Response(status_code=200)
