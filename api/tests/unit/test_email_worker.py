"""Sending one written email (D56): what is tried again, what ends, and what the service sees.
The row itself is exercised on the real database in ``test_email_cloud.py``."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest

from adaura.adapters.email import EmailError, EmailSender
from adaura.adapters.email.local import FixtureSender, UnavailableSender
from adaura.adapters.email_deliveries import Claimed, Written
from adaura.domain.email_addresses import address_hash, can_receive
from adaura.workers import email as worker

pytestmark = pytest.mark.anyio
CONTENT = Written("Eid is coming up", "Start today", "<p>Start today</p>",
                  "https://app.example/api/email/unsubscribe?token=secret-token")
ADDRESS = "owner@noor.pk"


class Row:
    """The delivery row, recording how each attempt ended."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, email: Claimed | None) -> None:
        self.ended: list[tuple[str, str | None]] = []
        self.waits: list[tuple[timedelta, str]] = []

        @asynccontextmanager
        async def transaction(*_: Any) -> AsyncIterator[None]:
            yield None

        async def claim(*_: Any) -> Claimed | None:
            return email

        async def end(_: Any, __: Any, status: str, *, code: str | None = None,
                      **___: Any) -> bool:
            self.ended.append((status, code))
            return True

        async def later(_: Any, __: Any, wait: timedelta, code: str) -> None:
            self.waits.append((wait, code))

        monkeypatch.setattr(worker, "business_transaction", transaction)
        for name, fake in (("claim", claim), ("end", end), ("try_later", later)):
            monkeypatch.setattr(worker, name, fake)


def claimed(attempt: int = 1, left: timedelta = timedelta(hours=20),
            address: str | None = ADDRESS) -> Claimed:
    return Claimed(uuid4(), "occasions", attempt, datetime.now(UTC) + left, CONTENT, address)


async def send(sender: EmailSender) -> str:
    return await worker.EmailWorker(None, sender, spacing=0).run(uuid4(), uuid4())  # type: ignore[arg-type]


async def test_an_email_is_sent_once_with_its_own_id_and_link(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    email, sender = claimed(), FixtureSender()
    row = Row(monkeypatch, email)
    assert await send(sender) == "sent" and await send(sender) == "sent"
    [message] = sender.sent  # the same key both times
    assert (message.to, message.reference) == (ADDRESS, str(email.id))
    assert message.unsubscribe_url == CONTENT.unsubscribe_url
    assert ADDRESS not in message.key
    assert row.ended == [("sent", None), ("sent", None)]


@pytest.mark.parametrize(("email", "outcome", "ended"), [
    (None, "duplicate", []),
    (claimed(address=None), "skipped", [("skipped", "not_wanted")]),
    (claimed(left=timedelta(seconds=-1)), "failed", [("failed", "expired")]),
])
async def test_an_email_that_must_not_go_out_is_never_sent(
    monkeypatch: pytest.MonkeyPatch, email: Claimed | None, outcome: str, ended: list[Any]
) -> None:
    row, sender = Row(monkeypatch, email), FixtureSender()
    assert await send(sender) == outcome
    assert sender.sent == [] and row.ended == ended


@pytest.mark.parametrize("code", ["email_unavailable", "email_rate_limited",
                                  "email_quota_exhausted"])
async def test_a_passing_problem_is_tried_again(monkeypatch: pytest.MonkeyPatch,
                                                code: str) -> None:
    row = Row(monkeypatch, claimed())
    wait = timedelta(minutes=30)
    assert await send(FixtureSender([EmailError(code, wait)])) == "retrying"
    assert row.waits == [(wait, code)] and row.ended == []


async def test_a_wrong_key_waits_an_hour_and_tells_the_operator(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    row = Row(monkeypatch, claimed())
    assert await send(FixtureSender([EmailError("email_misconfigured")])) == "retrying"
    assert await send(UnavailableSender()) == "retrying"
    assert [wait for wait, _ in row.waits] == [timedelta(hours=1)] * 2
    assert {r.levelno for r in caplog.records} == {logging.ERROR}


@pytest.mark.parametrize("code", ["email_refused", "email_key_reused", "email_outcome_unknown"])
async def test_a_final_refusal_ends_the_email(monkeypatch: pytest.MonkeyPatch, code: str) -> None:
    row = Row(monkeypatch, claimed())
    assert await send(FixtureSender([EmailError(code)])) == "failed"
    assert row.ended == [("failed", code)] and row.waits == []


async def test_no_try_is_planned_after_the_service_forgets_the_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    row = Row(monkeypatch, claimed(left=timedelta(minutes=20)))
    error = EmailError("email_quota_exhausted", timedelta(minutes=30))
    assert await send(FixtureSender([error])) == "failed"
    assert row.ended == [("failed", "email_quota_exhausted")]


async def test_logs_hold_no_address_words_or_link(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    email = claimed()
    Row(monkeypatch, email)
    await send(FixtureSender([EmailError("email_refused")]))
    assert caplog.records
    for private in (ADDRESS, CONTENT.subject, CONTENT.text, "secret-token"):
        assert private not in caplog.text and private not in repr(email)


async def test_emails_keep_a_distance(monkeypatch: pytest.MonkeyPatch) -> None:
    slept: list[float] = []

    async def sleep(seconds: float) -> None:
        slept.append(seconds)

    Row(monkeypatch, claimed())
    monkeypatch.setattr(worker.asyncio, "sleep", sleep)
    monkeypatch.setattr(worker.time, "monotonic", lambda: 100.0)
    emails = worker.EmailWorker(None, FixtureSender())  # type: ignore[arg-type]
    await emails.run(uuid4(), uuid4())
    await emails.run(uuid4(), uuid4())
    assert slept == [0, worker.SPACING]


@pytest.mark.parametrize(("address", "allowed"), [
    ("owner@noor.pk", True), ("Owner+ads@Gmail.com", True), ("delivered@resend.dev", True),
    (None, False), ("", False), ("nobody", False), ("a@example.com", False),
    ("a@shop.example.test", False), ("a@localhost", False), ("me+clerk_test@noor.pk", False),
])
def test_only_real_mailboxes_are_written_to(address: str | None, allowed: bool) -> None:
    assert can_receive(address) is allowed


def test_an_address_is_recognised_in_any_case_without_being_kept() -> None:
    assert address_hash(" Owner@Noor.PK ") == address_hash("owner@noor.pk")
    assert "noor" not in address_hash("owner@noor.pk")
