"""What a verified Paddle event asks the worker to do (FR-130, FR-134, FR-137, FR-138, D52).

Pure: no I/O. The worker reads the result and applies it in the business's transaction.

- A subscription event or a failed payment only asks for a readback: Paddle's current view of
  the subscription is the truth, so events arriving late or out of order converge.
- A completed subscription transaction opens a paid period; a completed one-time purchase is
  a top-up. Grants are keyed on the transaction, so a replay changes nothing.
- An approved refund or chargeback removes a top-up's unspent credits.
- Everything else is ignored, with a reason the inbox keeps.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

# Keys AdAura writes into a transaction's custom data at checkout. Paddle copies them to the
# subscription the transaction creates.
BUSINESS_KEY = "adaura_business_id"
CHECKOUT_KEY = "adaura_checkout_id"

# Transactions that carry no new paid period: a proration charge for a plan change (the
# upgrade difference is granted from the subscription snapshot) or a card update.
NO_PERIOD_ORIGINS = frozenset({"subscription_update", "subscription_payment_method_change"})
REFRESH_TYPES = frozenset({"transaction.past_due", "transaction.payment_failed"})
REFUND_ACTIONS = frozenset({"refund", "chargeback"})


@dataclass(frozen=True)
class CustomData:
    business_id: UUID
    checkout_id: UUID


@dataclass(frozen=True)
class RefreshSubscription:
    subscription_id: str


@dataclass(frozen=True)
class PaidPeriod:
    subscription_id: str
    transaction_id: str
    starts_at: datetime
    ends_at: datetime
    hint: CustomData | None


@dataclass(frozen=True)
class TopUp:
    transaction_id: str
    price_id: str
    hint: CustomData | None


@dataclass(frozen=True)
class Refund:
    adjustment_id: str
    transaction_id: str


@dataclass(frozen=True)
class Ignore:
    reason: str


Work = RefreshSubscription | PaidPeriod | TopUp | Refund | Ignore


@dataclass(frozen=True)
class SubscriptionSnapshot:
    id: str
    customer_id: str
    price_id: str
    status: str
    period_start: datetime | None
    period_end: datetime | None
    next_billed_at: datetime | None
    scheduled_change: str | None
    scheduled_change_at: datetime | None
    updated_at: datetime
    hint: CustomData | None


class MalformedEntity(ValueError):
    pass


def custom_data(raw: object) -> CustomData | None:
    """Both AdAura IDs as UUIDs, or None: anything else is not AdAura's checkout."""
    if not isinstance(raw, Mapping):
        return None
    try:
        return CustomData(UUID(str(raw[BUSINESS_KEY])), UUID(str(raw[CHECKOUT_KEY])))
    except (KeyError, ValueError):
        return None


def plan_work(event: Mapping[str, Any]) -> Work:
    kind = str(event.get("event_type", ""))
    data = event.get("data")
    if not isinstance(data, Mapping):
        return Ignore("malformed: no data")
    try:
        return _plan(kind, data)
    except (KeyError, TypeError, ValueError, IndexError) as error:
        return Ignore(f"malformed: {type(error).__name__}")


def _plan(kind: str, data: Mapping[str, Any]) -> Work:
    if kind.startswith("subscription."):
        return RefreshSubscription(_id(data["id"], "sub_"))
    if kind in REFRESH_TYPES:
        subscription = data.get("subscription_id")
        return RefreshSubscription(_id(subscription, "sub_")) if subscription else \
            Ignore(f"no_subscription: {kind}")
    if kind == "transaction.completed":
        return _completed(data)
    if kind in ("adjustment.created", "adjustment.updated"):
        if data.get("status") != "approved" or data.get("action") not in REFUND_ACTIONS:
            return Ignore(f"adjustment_{data.get('action')}_{data.get('status')}")
        return Refund(_id(data["id"], "adj_"), _id(data["transaction_id"], "txn_"))
    return Ignore(f"not_billing: {kind}")


def _completed(data: Mapping[str, Any]) -> Work:
    transaction = _id(data["id"], "txn_")
    hint = custom_data(data.get("custom_data"))
    subscription = data.get("subscription_id")
    if subscription:
        origin = str(data.get("origin", ""))
        if origin in NO_PERIOD_ORIGINS:
            return Ignore(f"no_period: {origin}")
        period = data["billing_period"]
        return PaidPeriod(_id(subscription, "sub_"), transaction, _time(period["starts_at"]),
                          _time(period["ends_at"]), hint)
    items = data["items"]
    if len(items) != 1:
        return Ignore("top_up_items")
    return TopUp(transaction, _id(items[0]["price"]["id"], "pri_"), hint)


def parse_subscription(data: Mapping[str, Any]) -> SubscriptionSnapshot:
    """Read a subscription entity from the Paddle API (FR-137 readback)."""
    try:
        recurring = [item for item in data["items"] if item.get("price", {}).get("billing_cycle")]
        period = data.get("current_billing_period") or {}
        change = data.get("scheduled_change") or {}
        return SubscriptionSnapshot(
            id=_id(data["id"], "sub_"),
            customer_id=_id(data["customer_id"], "ctm_"),
            price_id=_id((recurring or data["items"])[0]["price"]["id"], "pri_"),
            status=str(data["status"]),
            period_start=_optional_time(period.get("starts_at")),
            period_end=_optional_time(period.get("ends_at")),
            next_billed_at=_optional_time(data.get("next_billed_at")),
            scheduled_change=change.get("action"),
            scheduled_change_at=_optional_time(change.get("effective_at")),
            updated_at=_time(data["updated_at"]),
            hint=custom_data(data.get("custom_data")),
        )
    except (KeyError, TypeError, ValueError, IndexError) as error:
        raise MalformedEntity(f"subscription: {type(error).__name__}") from error


def _id(value: object, prefix: str) -> str:
    text = str(value)
    if not text.startswith(prefix) or len(text) > 64 or not text.isascii():
        raise ValueError(f"expected a {prefix} id")
    return text


def _time(value: object) -> datetime:
    parsed = datetime.fromisoformat(str(value))
    if parsed.tzinfo is None:
        raise ValueError("timestamp without a time zone")
    return parsed


def _optional_time(value: object) -> datetime | None:
    return _time(value) if value else None
