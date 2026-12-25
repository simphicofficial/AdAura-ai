import json
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from adaura.adapters.paddle import (
    SANDBOX_API,
    PaddleHttp,
    PaddleRejected,
    PaddleUnavailable,
    is_sandbox_key,
)

pytestmark = pytest.mark.anyio

KEY = "pdl_sdbx_apikey_01test"


def client(handler, sleeps: list[float] | None = None) -> PaddleHttp:  # type: ignore[no-untyped-def]
    async def sleep(seconds: float) -> None:
        if sleeps is not None:
            sleeps.append(seconds)

    return PaddleHttp(KEY, transport=httpx.MockTransport(handler), sleep=sleep)


def ok(data: object, meta: object = None) -> httpx.Response:
    return httpx.Response(200, json={"data": data, "meta": meta or {}})


def test_only_sandbox_keys_are_accepted() -> None:
    assert is_sandbox_key("pdl_sdbx_apikey_01abc")
    assert not is_sandbox_key("pdl_live_apikey_01abc")
    assert not is_sandbox_key("0123456789abcdef0123456789abcdef")
    with pytest.raises(ValueError):
        PaddleHttp("pdl_live_apikey_01abc")


async def test_an_existing_customer_is_reused_by_email() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return ok([{"id": "ctm_01old", "email": "owner@noor.test"}])

    assert await client(handler).find_or_create_customer("Owner@Noor.test", "Noor") == "ctm_01old"
    assert str(seen[0].url).startswith(SANDBOX_API + "/customers")
    assert seen[0].url.params["email"] == "owner@noor.test"
    assert seen[0].headers["authorization"] == f"Bearer {KEY}"


async def test_a_new_customer_is_created_when_none_exists() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            return ok([])
        assert json.loads(request.content) == {"email": "owner@noor.test", "name": "Noor"}
        return httpx.Response(201, json={"data": {"id": "ctm_01new"}})

    assert await client(handler).find_or_create_customer("owner@noor.test", "Noor") == "ctm_01new"


async def test_a_transaction_carries_the_catalog_price_and_custom_data() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert request.url.path == "/transactions"
        assert body == {"customer_id": "ctm_01a", "collection_mode": "automatic",
                        "items": [{"price_id": "pri_01a", "quantity": 1}],
                        "custom_data": {"adaura_checkout_id": "c"}}
        return httpx.Response(201, json={"data": {"id": "txn_01a", "status": "ready"}})

    txn = await client(handler).create_transaction("ctm_01a", "pri_01a",
                                                   {"adaura_checkout_id": "c"})
    assert txn == "txn_01a"


async def test_rate_limits_are_retried_after_the_providers_delay() -> None:
    sleeps: list[float] = []
    answers = iter([httpx.Response(429, headers={"Retry-After": "7"}),
                    httpx.Response(503), ok({"id": "sub_01a", "status": "active"})])
    paddle = client(lambda request: next(answers), sleeps)
    assert (await paddle.get_subscription("sub_01a"))["id"] == "sub_01a"
    assert len(sleeps) == 2 and sleeps[0] >= 7


async def test_a_refusal_is_not_retried_and_keeps_paddles_code() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(400, json={"error": {"code": "bad_request", "detail": "x"}})

    with pytest.raises(PaddleRejected) as raised:
        await client(handler).get_subscription("sub_01a")
    assert raised.value.code == "bad_request" and calls == 1


async def test_a_provider_outage_ends_as_unavailable() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    with pytest.raises(PaddleUnavailable):
        await client(handler, []).get_subscription("sub_01a")


async def test_a_portal_session_is_scoped_to_the_subscription() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/customers/ctm_01a/portal-sessions"
        assert json.loads(request.content) == {"subscription_ids": ["sub_01a"]}
        return httpx.Response(201, json={"data": {"urls": {"general": {
            "overview": "https://sandbox-customer-portal.paddle.com/x"}}}})

    url = await client(handler).portal_url("ctm_01a", ["sub_01a"])
    assert url == "https://sandbox-customer-portal.paddle.com/x"


async def test_completed_transactions_follow_every_page() -> None:
    since = datetime(2026, 12, 12, tzinfo=UTC)

    def handler(request: httpx.Request) -> httpx.Response:
        if "after" not in request.url.params:
            assert request.url.params["status"] == "completed"
            assert request.url.params["updated_at[GTE]"] == "2026-12-12T00:00:00Z"
            return ok([{"id": "txn_01"}], {"pagination": {
                "has_more": True, "next": f"{SANDBOX_API}/transactions?after=txn_01"}})
        return ok([{"id": "txn_02"}], {"pagination": {"has_more": False}})

    found = await client(handler).completed_transactions(since)
    assert [t["id"] for t in found] == ["txn_01", "txn_02"]


async def test_pages_never_leave_paddles_host() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return ok([{"id": "txn_01"}], {"pagination": {
            "has_more": True, "next": "https://evil.test/transactions?after=x"}})

    with pytest.raises(PaddleUnavailable):
        await client(handler).completed_transactions(datetime.now(UTC) - timedelta(days=1))


@pytest.mark.parametrize("charge", [True, False])
async def test_a_plan_change_sends_the_whole_plan_and_how_to_bill(charge: bool) -> None:
    seen: list[tuple[str, str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path, json.loads(request.content)))
        return ok({"id": "sub_01a"})

    paddle = client(handler)
    await paddle.preview_change("sub_01a", "pri_01b", charge)
    await paddle.change_plan("sub_01a", "pri_01b", charge)
    body = {"items": [{"price_id": "pri_01b", "quantity": 1}]}
    body |= ({"proration_billing_mode": "prorated_immediately",
              "on_payment_failure": "prevent_change"} if charge
             else {"proration_billing_mode": "do_not_bill"})
    assert seen == [("PATCH", "/subscriptions/sub_01a/preview", body),
                    ("PATCH", "/subscriptions/sub_01a", body)]


async def test_a_plan_change_that_may_have_charged_is_never_repeated() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        assert request.extensions["timeout"]["read"] == 30.0
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(PaddleUnavailable):
        await client(handler).change_plan("sub_01a", "pri_01b", True)
    assert calls == 1
