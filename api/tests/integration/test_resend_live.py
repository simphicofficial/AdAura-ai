"""The Resend sender against the real API (D53). ``provider`` evidence that Resend accepts our
request and recognises a repeated key; delivery itself shows in Resend's dashboard.

Runs only with ``ADAURA_RUN_LIVE_TESTS=1`` and ``ADAURA_RESEND_API_KEY``. It sends three emails
to Resend's own test addresses, never to a person, and they count towards the account's quota.
Each is a real occasion email with its unsubscribe headers; once a webhook exists, Resend reports
a delivery, a bounce and a complaint for them. The sender is ``ADAURA_EMAIL_FROM``, or Resend's
shared test sender. The key is never printed.
"""

import os
from collections.abc import AsyncIterator
from datetime import date
from uuid import uuid4

import pytest

from adaura.adapters.email import EmailMessage
from adaura.adapters.email.resend import ResendSender
from adaura.domain.planning.occasion_emails import compose, email_window, occasions_to_email
from adaura.domain.planning.occasions import Region, expand
from adaura.settings import WorkerSettings
from adaura.workers.occasion_emails import Site
from tests.fixtures.occasion_catalog import real_catalog

pytestmark = [pytest.mark.integration, pytest.mark.live, pytest.mark.anyio]
TEST_SENDER = "AdAura <onboarding@resend.dev>"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
async def sender() -> AsyncIterator[ResendSender]:
    if os.getenv("ADAURA_RUN_LIVE_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_LIVE_TESTS=1 to call Resend.")
    settings = WorkerSettings()
    if settings.resend_api_key is None:
        pytest.skip("Set ADAURA_RESEND_API_KEY for live checks.")
    service = ResendSender(settings.resend_api_key.get_secret_value(),
                           settings.email_from or TEST_SENDER)
    yield service
    await service.aclose()


@pytest.mark.parametrize("mailbox", ["delivered", "bounced", "complained"])
async def test_resend_accepts_an_occasion_email_once(sender: ResendSender, mailbox: str) -> None:
    today, reference = date(2027, 2, 8), str(uuid4())
    site = Site("https://app.example", "1 Test Street, Lahore")
    window = email_window(today)
    found = occasions_to_email(expand(real_catalog(), [], [], Region.PK, window, today), (),
                               today, None)
    content = compose(found, today, "AdAura live check", lambda page: site.link("org_x", page))
    written = site.write(content, "t" * 43, site.link("org_x", "/notifications"))
    message = EmailMessage(
        to=f"{mailbox}@resend.dev", subject=written.subject, text=written.text,
        html=written.html, kind="live_check", key=f"live_check/{reference}",
        reference=reference, unsubscribe_url=written.unsubscribe_url)
    receipt = await sender.send(message)
    assert receipt.provider == "resend" and receipt.message_id
    assert await sender.send(message) == receipt
