"""Paddle Billing webhook bodies and API entities in the shape Paddle sends them (API version 1,
checked against developer.paddle.com on 15 December 2026). IDs are made up; amounts are minor
units. Recorded sandbox payloads replace these once the sandbox account is connected."""

import json
from typing import Any
from uuid import UUID

PRICE_STARTER = "pri_01starter"
PRICE_GROWTH = "pri_01growth"
PRICE_TOP_UP = "pri_01topup"


def custom(business_id: UUID, checkout_id: UUID) -> dict[str, str]:
    return {"adaura_business_id": str(business_id), "adaura_checkout_id": str(checkout_id)}


def subscription(
    sub_id: str = "sub_01a",
    status: str = "active",
    price: str = PRICE_STARTER,
    updated_at: str = "2026-12-15T10:00:00.123456Z",
    starts_at: str = "2026-12-15T10:00:00Z",
    ends_at: str = "2027-01-15T10:00:00Z",
    custom_data: dict[str, str] | None = None,
    scheduled_change: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "id": sub_id,
        "status": status,
        "customer_id": "ctm_01a",
        "items": [{"status": "active", "quantity": 1,
                   "price": {"id": price, "billing_cycle": {"interval": "month",
                                                            "frequency": 1}}}],
        "current_billing_period": {"starts_at": starts_at, "ends_at": ends_at}
        if status != "canceled" else None,
        "next_billed_at": ends_at if status == "active" else None,
        "scheduled_change": scheduled_change,
        "custom_data": custom_data,
        "updated_at": updated_at,
    }


def transaction(
    txn_id: str = "txn_01a",
    origin: str = "web",
    sub_id: str | None = "sub_01a",
    price: str = PRICE_STARTER,
    custom_data: dict[str, str] | None = None,
    starts_at: str = "2026-12-15T10:00:00Z",
    ends_at: str = "2027-01-15T10:00:00Z",
) -> dict[str, Any]:
    return {
        "id": txn_id,
        "status": "completed",
        "origin": origin,
        "customer_id": "ctm_01a",
        "subscription_id": sub_id,
        "custom_data": custom_data,
        "items": [{"quantity": 1, "price": {"id": price}}],
        "billing_period": {"starts_at": starts_at, "ends_at": ends_at} if sub_id else None,
    }


def adjustment(
    adj_id: str = "adj_01a", action: str = "refund", status: str = "approved",
    txn_id: str = "txn_01top",
) -> dict[str, Any]:
    return {"id": adj_id, "action": action, "status": status, "transaction_id": txn_id,
            "subscription_id": None, "items": [{"type": "full"}]}


def event(event_type: str, data: dict[str, Any], event_id: str = "evt_01a",
          occurred_at: str = "2026-12-15T10:00:01.000000Z") -> dict[str, Any]:
    return {"event_id": event_id, "event_type": event_type, "occurred_at": occurred_at,
            "notification_id": "ntf_01a", "data": data}


def body(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, separators=(",", ":")).encode()
