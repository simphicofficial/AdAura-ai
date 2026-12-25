"""The email contract (D53). Every email service must pass the shared tests in this file: add
the new one to ``SERVICES`` and nothing else here should need to change."""

from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import timedelta

import pytest

from adaura.adapters.email import EmailError, EmailMessage, EmailSender, make_email_sender
from adaura.adapters.email.local import FixtureSender, UnavailableSender
from adaura.domain.campaigns.jobs import FailureClass
from tests.unit.resend_fake import KEY, SENDER, FakeResend, resend

pytestmark = pytest.mark.anyio

MESSAGE = EmailMessage(
    to="owner@noor.test", subject="Your ad images are ready", text="Open AdAura to see them.",
    html="<p>Open AdAura to see them.</p>", kind="job_succeeded", key="job.succeeded/0001",
)


@dataclass
class Service:
    """A sender under test and how many separate emails its provider really accepted."""

    sender: EmailSender
    accepted: Callable[[], int]


def fixture_service() -> Service:
    sender = FixtureSender()
    return Service(sender, lambda: len(sender.sent))


def resend_service() -> Service:
    server = FakeResend()
    return Service(resend(server), lambda: len(server.accepted))


SERVICES = {"fixture": fixture_service, "resend": resend_service}


@pytest.fixture(params=SERVICES)
def service(request: pytest.FixtureRequest) -> Service:
    return SERVICES[request.param]()


# Shared: every service ---------------------------------------------------------------------

async def test_an_accepted_email_returns_the_services_name_and_id(service: Service) -> None:
    receipt = await service.sender.send(MESSAGE)
    assert receipt.provider == service.sender.provider and receipt.message_id
    assert service.accepted() == 1


async def test_repeating_an_email_sends_it_once(service: Service) -> None:
    first = await service.sender.send(MESSAGE)
    assert await service.sender.send(MESSAGE) == first
    assert service.accepted() == 1


async def test_two_keys_are_two_emails(service: Service) -> None:
    first = await service.sender.send(MESSAGE)
    second = await service.sender.send(replace(MESSAGE, key="job.succeeded/0002"))
    assert first.message_id != second.message_id and service.accepted() == 2


async def test_a_key_is_never_reused_for_a_different_email(service: Service) -> None:
    await service.sender.send(MESSAGE)
    with pytest.raises(EmailError) as error:
        await service.sender.send(replace(MESSAGE, subject="Something else"))
    assert (error.value.code, error.value.failure) == ("email_key_reused",
                                                       FailureClass.INVALID_INPUT)
    assert service.accepted() == 1


async def test_plain_text_is_enough(service: Service) -> None:
    assert await service.sender.send(replace(MESSAGE, html=None))


async def test_a_service_can_be_closed(service: Service) -> None:
    await service.sender.aclose()


# The message -------------------------------------------------------------------------------

@pytest.mark.parametrize("to", [
    "", "owner", "owner@noor", "a@noor.test,b@noor.test", "a@noor.test; b@noor.test",
    "a@noor.test\r\nBcc: b@noor.test", "Owner <owner@noor.test>", "x" * 250 + "@noor.test",
])
def test_only_one_plain_address_is_a_recipient(to: str) -> None:
    with pytest.raises(EmailError) as error:
        replace(MESSAGE, to=to)
    assert error.value.code == "email_refused"


@pytest.mark.parametrize("subject", ["", "  ", "Hi\nBcc: b@noor.test", "Hi\rthere"])
def test_a_subject_is_one_line_of_text(subject: str) -> None:
    with pytest.raises(EmailError, match="email_refused"):
        replace(MESSAGE, subject=subject)


def test_an_email_needs_plain_text() -> None:
    with pytest.raises(EmailError, match="email_refused"):
        replace(MESSAGE, text=" ")


@pytest.mark.parametrize("change", [
    {"key": ""}, {"key": "k" * 257}, {"key": "two words"}, {"key": "a\nb"}, {"key": "é"},
    {"kind": ""}, {"kind": "job.failed"}, {"kind": "job failed"},
])
def test_a_key_and_kind_every_service_accepts_are_required(change: dict[str, str]) -> None:
    with pytest.raises(ValueError):
        replace(MESSAGE, **change)


def test_printing_a_message_shows_no_address_or_content() -> None:
    shown = repr(MESSAGE)
    assert "job.succeeded/0001" in shown
    assert not any(part in shown for part in (MESSAGE.to, MESSAGE.subject, MESSAGE.text))


# Test senders and the switch ---------------------------------------------------------------

async def test_the_fixture_can_fail_and_then_recover() -> None:
    sender = FixtureSender([EmailError("email_rate_limited", timedelta(seconds=3))])
    with pytest.raises(EmailError) as error:
        await sender.send(MESSAGE)
    assert error.value.failure is FailureClass.RATE_LIMITED
    assert error.value.retry_after == timedelta(seconds=3) and not sender.sent
    await sender.send(MESSAGE)
    assert sender.sent == [MESSAGE]


async def test_switched_off_email_refuses_clearly() -> None:
    with pytest.raises(EmailError) as error:
        await UnavailableSender().send(MESSAGE)
    assert (error.value.code, error.value.failure) == ("email_off", FailureClass.INVALID_INPUT)


@pytest.mark.parametrize(("provider", "key", "sender", "expected"), [
    ("off", KEY, SENDER, "off"), ("fixture", None, None, "fixture"),
    ("resend", KEY, SENDER, "resend"), ("resend", None, SENDER, "off"),
    ("resend", KEY, None, "off"),
])
async def test_the_setting_alone_chooses_the_service(
        provider: str, key: str | None, sender: str | None, expected: str) -> None:
    chosen = make_email_sender(provider, key, sender)
    assert chosen.provider == expected
    await chosen.aclose()
