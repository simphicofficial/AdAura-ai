"""The Resend sender against the real API (D53). ``provider`` evidence that Resend accepts our
request and recognises a repeated key; delivery itself shows in Resend's dashboard.

Runs only with ``ADAURA_RUN_LIVE_TESTS=1`` and ``ADAURA_RESEND_API_KEY``. It sends one email to
Resend's own test address, never to a person, and uses one email of the account's quota. The
sender is ``ADAURA_EMAIL_FROM``, or Resend's shared test sender. The key is never printed.
"""

import os
from uuid import uuid4

import pytest

from adaura.adapters.email import EmailMessage
from adaura.adapters.email.resend import ResendSender
from adaura.settings import WorkerSettings

pytestmark = [pytest.mark.integration, pytest.mark.live, pytest.mark.anyio]
TEST_SENDER = "AdAura <onboarding@resend.dev>"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


async def test_resend_accepts_an_email_once() -> None:
    if os.getenv("ADAURA_RUN_LIVE_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_LIVE_TESTS=1 to call Resend.")
    settings = WorkerSettings()
    if settings.resend_api_key is None:
        pytest.skip("Set ADAURA_RESEND_API_KEY for live checks.")
    sender = ResendSender(settings.resend_api_key.get_secret_value(),
                          settings.email_from or TEST_SENDER)
    message = EmailMessage(
        to="delivered@resend.dev", subject="AdAura adapter check", kind="live_check",
        text="A test email from AdAura's own checks.", key=f"live_check/{uuid4()}")
    try:
        receipt = await sender.send(message)
        assert receipt.provider == "resend" and receipt.message_id
        assert await sender.send(message) == receipt
    finally:
        await sender.aclose()
