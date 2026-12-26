"""Resend's own request and answers (D53), from its documentation read on 25 December 2026.
What every service must do is in ``test_email_adapters.py``."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from adaura.adapters.email import EmailError
from adaura.adapters.email.resend import until_midnight_utc
from adaura.domain.campaigns.jobs import FailureClass
from tests.unit.resend_fake import KEY, SENDER, FakeResend, failure, resend
from tests.unit.test_email_adapters import MESSAGE

pytestmark = pytest.mark.anyio

OWN_ADDRESS_ONLY = "You can only send testing emails to your own email address (me@noor.test)."


async def refused(answer: httpx.Response) -> EmailError:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return answer

    with pytest.raises(EmailError) as error:
        await resend(handler).send(MESSAGE)
    assert len(calls) == 1, "the job system retries, not the sender"
    return error.value


async def test_the_request_is_the_documented_one() -> None:
    server = FakeResend()
    receipt = await resend(server).send(MESSAGE)
    request = server.requests[0]
    assert (request.method, str(request.url)) == ("POST", "https://api.resend.com/emails")
    assert request.headers["Authorization"] == f"Bearer {KEY}"
    assert request.headers["Idempotency-Key"] == MESSAGE.key
    # Resend answers 403 to a request without a User-Agent.
    assert request.headers["User-Agent"]
    assert server.body == {
        "from": SENDER, "to": [MESSAGE.to], "subject": MESSAGE.subject, "text": MESSAGE.text,
        "html": MESSAGE.html, "tags": [{"name": "kind", "value": MESSAGE.kind}],
    }
    assert (receipt.provider, receipt.message_id) == ("resend", "id-1")


async def test_our_id_and_the_unsubscribe_link_reach_the_mailbox() -> None:
    """RFC 8058 needs both headers; the tag comes back in delivery reports."""
    server = FakeResend()
    link = "https://app.example/api/email/unsubscribe?token=abc"
    await resend(server).send(replace(MESSAGE, reference="0001", unsubscribe_url=link))
    assert server.body["headers"] == {"List-Unsubscribe": f"<{link}>",
                                      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}
    assert {"name": "reference", "value": "0001"} in server.body["tags"]  # type: ignore[operator]


async def test_an_email_without_html_sends_none() -> None:
    server = FakeResend()
    await resend(server).send(replace(MESSAGE, html=None))
    assert "html" not in server.body


@pytest.mark.parametrize(("status", "name", "message", "code", "kind"), [
    (500, "application_error", "", "email_unavailable", FailureClass.TRANSIENT),
    (503, "service_unavailable", "", "email_unavailable", FailureClass.TRANSIENT),
    (409, "concurrent_idempotent_requests", "", "email_unavailable", FailureClass.TRANSIENT),
    (409, "invalid_idempotent_request", "", "email_key_reused", FailureClass.INVALID_INPUT),
    (429, "rate_limit_exceeded", "", "email_rate_limited", FailureClass.RATE_LIMITED),
    (429, "daily_quota_exceeded", "", "email_quota_exhausted", FailureClass.RATE_LIMITED),
    (429, "monthly_quota_exceeded", "", "email_quota_exhausted", FailureClass.RATE_LIMITED),
    (400, "validation_error", "API key is invalid", "email_misconfigured",
     FailureClass.INVALID_INPUT),
    (401, "validation_error", "API key is invalid", "email_misconfigured",
     FailureClass.INVALID_INPUT),
    (401, "missing_api_key", "", "email_misconfigured", FailureClass.INVALID_INPUT),
    (403, "suspended_api_key", "", "email_misconfigured", FailureClass.INVALID_INPUT),
    (403, "validation_error", OWN_ADDRESS_ONLY, "email_misconfigured",
     FailureClass.INVALID_INPUT),
    (400, "validation_error", "Invalid `to` field", "email_refused",
     FailureClass.INVALID_INPUT),
    (422, "missing_required_field", "", "email_refused", FailureClass.INVALID_INPUT),
])
async def test_each_documented_error_has_one_meaning(
        status: int, name: str, message: str, code: str, kind: FailureClass) -> None:
    error = await refused(failure(status, name, message))
    assert (error.code, error.failure, error.detail) == (code, kind, name)


async def test_a_rate_limit_waits_as_long_as_resend_asks() -> None:
    error = await refused(failure(429, "rate_limit_exceeded", headers={"retry-after": "2"}))
    assert error.retry_after == timedelta(seconds=2)


async def test_a_used_up_quota_waits_for_the_next_utc_day() -> None:
    error = await refused(failure(429, "daily_quota_exceeded", headers={"retry-after": "1"}))
    assert error.retry_after is not None
    assert abs(error.retry_after - until_midnight_utc(datetime.now(UTC))) < timedelta(minutes=1)


def test_the_utc_day_ends_at_midnight() -> None:
    assert until_midnight_utc(datetime(2026, 12, 31, 23, 0, tzinfo=UTC)) == timedelta(hours=1)
    assert until_midnight_utc(datetime(2026, 12, 25, tzinfo=UTC)) == timedelta(days=1)


@pytest.mark.parametrize(("answer", "code"), [
    (httpx.Response(502, text="<html>Bad gateway</html>"), "email_unavailable"),
    (httpx.Response(403, text="error code: 1010"), "email_misconfigured"),
    (httpx.Response(302, headers={"location": "https://elsewhere.test"}), "email_unavailable"),
    # Accepted or not, nobody can tell: the same key makes another try safe.
    (httpx.Response(200, text="ok"), "email_unavailable"),
    (httpx.Response(200, json=["id"]), "email_unavailable"),
    (httpx.Response(200, json={"id": ""}), "email_unavailable"),
])
async def test_an_unreadable_answer_goes_by_its_status(answer: httpx.Response,
                                                       code: str) -> None:
    assert (await refused(answer)).code == code


async def test_a_lost_answer_may_be_retried_with_the_same_key() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("no answer", request=request)

    with pytest.raises(EmailError) as error:
        await resend(handler).send(MESSAGE)
    assert error.value.failure is FailureClass.TRANSIENT and error.value.detail == "ReadTimeout"


@pytest.mark.parametrize("name", ["me@noor.test", "Key re_unit is wrong", "x" * 200])
async def test_an_error_never_carries_an_address_or_the_key(name: str) -> None:
    for answer in (failure(403, "validation_error", OWN_ADDRESS_ONLY), failure(422, name)):
        error = await refused(answer)
        shown = f"{error!r} {error} {error.detail}"
        assert not any(part in shown for part in (
            "me@noor.test", MESSAGE.to, MESSAGE.subject, KEY, "x" * 65))
