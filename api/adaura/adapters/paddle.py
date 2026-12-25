"""Paddle Billing sandbox (FR-128 to FR-140, D17, D52).

Only the sandbox API is reachable: the base URL is fixed and a key that is not a sandbox key
is refused, so this adapter cannot charge real money. Provider failures are classified once:
``PaddleUnavailable`` (network, 5xx, 429: retried here with jitter, honouring Retry-After)
and ``PaddleRejected`` (any other 4xx, never retried). Secrets never appear in errors or logs.
"""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

import httpx

from adaura.domain.campaigns.jobs import RetryPolicy, next_delay

SANDBOX_API = "https://sandbox-api.paddle.com"
SANDBOX_KEY_PREFIX = "pdl_sdbx_apikey_"
POLICY = RetryPolicy(max_attempts=3, base=timedelta(milliseconds=500), cap=timedelta(seconds=8))
MAX_PAGES = 20
# A plan change waits while Paddle attempts the payment.
CHARGE_TIMEOUT = 30.0


class PaddleError(Exception):
    def __init__(self, code: str, status: int | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


class PaddleUnavailable(PaddleError):
    """Paddle could not answer now. The caller may try again later."""


class PaddleRejected(PaddleError):
    """Paddle refused the request. Repeating it unchanged will fail again."""


def is_sandbox_key(key: str) -> bool:
    return key.startswith(SANDBOX_KEY_PREFIX) and len(key) > len(SANDBOX_KEY_PREFIX)


class PaddleBilling(Protocol):
    async def find_or_create_customer(self, email: str, name: str | None) -> str: ...

    async def create_transaction(self, customer_id: str, price_id: str,
                                 custom_data: dict[str, str]) -> str: ...

    async def get_subscription(self, subscription_id: str) -> dict[str, Any]: ...

    async def preview_change(self, subscription_id: str, price_id: str,
                             charge: bool) -> dict[str, Any]: ...

    async def change_plan(self, subscription_id: str, price_id: str,
                          charge: bool) -> dict[str, Any]: ...

    async def portal_url(self, customer_id: str, subscription_ids: list[str]) -> str: ...

    async def completed_transactions(self, since: datetime) -> list[dict[str, Any]]: ...


Sleep = Callable[[float], Awaitable[None]]


class PaddleHttp:
    def __init__(self, api_key: str, transport: httpx.AsyncBaseTransport | None = None,
                 sleep: Sleep = asyncio.sleep, timeout: float = 10.0) -> None:
        if not is_sandbox_key(api_key):
            raise ValueError("Only a Paddle sandbox API key is accepted.")
        self._client = httpx.AsyncClient(
            base_url=SANDBOX_API, transport=transport, timeout=timeout,
            headers={"Authorization": f"Bearer {api_key}", "Paddle-Version": "1"},
        )
        self._sleep = sleep

    async def aclose(self) -> None:
        await self._client.aclose()

    async def find_or_create_customer(self, email: str, name: str | None) -> str:
        address = email.strip().lower()
        found = await self._request("GET", "/customers", params={"email": address})
        if found["data"]:
            return str(found["data"][0]["id"])
        body: dict[str, Any] = {"email": address}
        if name:
            body["name"] = name
        created = await self._request("POST", "/customers", json=body)
        return str(created["data"]["id"])

    async def create_transaction(self, customer_id: str, price_id: str,
                                 custom_data: dict[str, str]) -> str:
        answer = await self._request("POST", "/transactions", json={
            "customer_id": customer_id, "collection_mode": "automatic",
            "items": [{"price_id": price_id, "quantity": 1}], "custom_data": custom_data,
        })
        return str(answer["data"]["id"])

    async def get_subscription(self, subscription_id: str) -> dict[str, Any]:
        answer = await self._request("GET", f"/subscriptions/{subscription_id}")
        return dict(answer["data"])

    async def preview_change(self, subscription_id: str, price_id: str,
                             charge: bool) -> dict[str, Any]:
        """What the change would cost now. Changes nothing."""
        answer = await self._request("PATCH", f"/subscriptions/{subscription_id}/preview",
                                     json=_plan_change(price_id, charge))
        return dict(answer["data"])

    async def change_plan(self, subscription_id: str, price_id: str,
                          charge: bool) -> dict[str, Any]:
        """Move the subscription to another price now. Sent once and never retried: a lost
        answer may hide a payment, so the caller reads the subscription back instead."""
        answer = await self._request("PATCH", f"/subscriptions/{subscription_id}", attempts=1,
                                     json=_plan_change(price_id, charge), timeout=CHARGE_TIMEOUT)
        return dict(answer["data"])

    async def portal_url(self, customer_id: str, subscription_ids: list[str]) -> str:
        answer = await self._request("POST", f"/customers/{customer_id}/portal-sessions",
                                     json={"subscription_ids": subscription_ids})
        return str(answer["data"]["urls"]["general"]["overview"])

    async def completed_transactions(self, since: datetime) -> list[dict[str, Any]]:
        stamp = since.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        found: list[dict[str, Any]] = []
        answer = await self._request("GET", "/transactions", params={
            "status": "completed", "updated_at[GTE]": stamp, "per_page": "100"})
        for _ in range(MAX_PAGES):
            found.extend(answer["data"])
            pagination = answer.get("meta", {}).get("pagination", {})
            following = pagination.get("next")
            if not pagination.get("has_more") or not following:
                return found
            if not str(following).startswith(SANDBOX_API + "/"):
                raise PaddleUnavailable("unexpected_page_host")
            answer = await self._request("GET", str(following).removeprefix(SANDBOX_API))
        raise PaddleUnavailable("too_many_pages")

    async def _request(self, method: str, path: str, attempts: int = POLICY.max_attempts,
                       **kwargs: Any) -> dict[str, Any]:
        for attempt in range(1, attempts + 1):
            retry_after: timedelta | None = None
            try:
                response = await self._client.request(method, path, **kwargs)
            except httpx.HTTPError as error:
                failure: PaddleError = PaddleUnavailable(type(error).__name__)
            else:
                if response.status_code < 400:
                    return dict(response.json())
                code = _error_code(response)
                if response.status_code != 429 and response.status_code < 500:
                    raise PaddleRejected(code, response.status_code)
                failure = PaddleUnavailable(code, response.status_code)
                retry_after = _retry_after(response)
            if attempt == attempts:
                raise failure
            await self._sleep(next_delay(POLICY, attempt, retry_after).total_seconds())
        raise PaddleUnavailable("unreachable")  # pragma: no cover - the loop always returns


def _plan_change(price_id: str, charge: bool) -> dict[str, Any]:
    """``items`` is always the subscription's complete list. A declined card leaves the plan as
    it was; an uncharged change is billed at the new price from the next renewal."""
    billing = ({"proration_billing_mode": "prorated_immediately",
                "on_payment_failure": "prevent_change"} if charge
               else {"proration_billing_mode": "do_not_bill"})
    return {"items": [{"price_id": price_id, "quantity": 1}], **billing}


def _error_code(response: httpx.Response) -> str:
    try:
        return str(response.json()["error"]["code"])
    except (ValueError, KeyError, TypeError):
        return f"http_{response.status_code}"


def _retry_after(response: httpx.Response) -> timedelta | None:
    value = response.headers.get("Retry-After", "")
    return timedelta(seconds=int(value)) if value.isdigit() else None
