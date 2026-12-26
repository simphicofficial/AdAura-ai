"""Resend (D53): one call, ``POST /emails``.

Called directly and not through Resend's Python SDK: the SDK keeps the API key in one global
variable for the whole process and adds the ``requests`` package, for a single endpoint.
Resend's documentation names this case, building your own wrapper, as a fit for the raw API.

From that documentation (read on 25 December 2026), and easy to get wrong:

* A request without a ``User-Agent`` is refused with 403.
* ``Idempotency-Key`` is remembered for 24 hours. A repeat returns the first answer; the same
  key with a different body, which includes the From address, is refused with 409.
* 429 has three causes, told apart only by the error's ``name``.
* A wrong API key is answered with 400, 401 or 403.
* An error's ``message`` can hold an email address, so it is read here and never kept.
* 200 means accepted. Bounces and suppressed addresses are reported later by webhook.
"""

import re
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from adaura.adapters.email.base import (
    KEY_REUSED,
    MISCONFIGURED,
    QUOTA_EXHAUSTED,
    RATE_LIMITED,
    REFUSED,
    UNAVAILABLE,
    EmailError,
    EmailMessage,
    EmailReceipt,
)
from adaura.adapters.http_errors import retry_after

API = "https://api.resend.com"
USER_AGENT = "adaura/1.0"
TIMEOUT = 30.0

_BY_NAME = {
    "concurrent_idempotent_requests": UNAVAILABLE,
    "invalid_idempotent_request": KEY_REUSED,
    "daily_quota_exceeded": QUOTA_EXHAUSTED,
    "monthly_quota_exceeded": QUOTA_EXHAUSTED,
}
_NAME = re.compile(r"[a-z0-9_]{1,64}")


class ResendSender:
    provider = "resend"

    def __init__(self, api_key: str, sender: str,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._sender = sender
        self._client = httpx.AsyncClient(
            base_url=API, transport=transport, timeout=TIMEOUT,
            headers={"Authorization": f"Bearer {api_key}", "User-Agent": USER_AGENT},
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def send(self, message: EmailMessage) -> EmailReceipt:
        body: dict[str, Any] = {
            "from": self._sender, "to": [message.to], "subject": message.subject,
            "text": message.text, "tags": [{"name": "kind", "value": message.kind}],
        }
        if message.html is not None:
            body["html"] = message.html
        if message.reference is not None:
            body["tags"].append({"name": "reference", "value": message.reference})
        if message.unsubscribe_url is not None:
            body["headers"] = {"List-Unsubscribe": f"<{message.unsubscribe_url}>",
                               "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}
        try:
            response = await self._client.post("/emails", json=body,
                                               headers={"Idempotency-Key": message.key})
        except httpx.HTTPError as error:
            raise EmailError(UNAVAILABLE, detail=type(error).__name__) from None
        answer = _json_object(response)
        if not response.is_success:
            raise _refusal(response, answer)
        message_id = answer.get("id")
        if not isinstance(message_id, str) or not message_id:
            raise EmailError(UNAVAILABLE, detail="no_message_id")
        return EmailReceipt(self.provider, message_id)


def _json_object(response: httpx.Response) -> dict[str, Any]:
    try:
        answer = response.json()
    except ValueError:
        return {}
    return answer if isinstance(answer, dict) else {}


def _refusal(response: httpx.Response, answer: dict[str, Any]) -> EmailError:
    status, name = response.status_code, str(answer.get("name", ""))
    code = _BY_NAME.get(name) or _by_status(status, str(answer.get("message", "")))
    wait = (until_midnight_utc(datetime.now(UTC)) if code == QUOTA_EXHAUSTED
            else retry_after(response))
    return EmailError(code, wait, name if _NAME.fullmatch(name) else f"http_{status}")


def _by_status(status: int, message: str) -> str:
    if status == 429:
        return RATE_LIMITED
    if status in (401, 403) or (status == 400 and "api key" in message.casefold()):
        return MISCONFIGURED
    if status < 400 or status == 408 or status >= 500:
        return UNAVAILABLE
    return REFUSED


def until_midnight_utc(now: datetime) -> timedelta:
    """Resend's daily quota resets at midnight UTC. A used-up monthly quota is tried again once
    a day too, because its reset date is not in the answer."""
    tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return tomorrow - now
