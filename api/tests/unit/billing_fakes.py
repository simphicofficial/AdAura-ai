"""In-memory stand-ins for the billing stores and Paddle. ``FakeEvents`` keeps the same rules
as the definer functions in ``20261215190553_billing_sync``: grants keyed on Paddle IDs, a
snapshot applied only when newer, and one open subscription per business. The cloud tests
prove the SQL keeps them too."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from adaura.adapters.billing_events import InboxRow, UnknownPrice
from adaura.adapters.paddle import PaddleRejected, PaddleUnavailable
from adaura.domain.billing.paddle_events import PaidPeriod, SubscriptionSnapshot
from tests.fixtures import paddle_payloads as p

PRICES = {p.PRICE_STARTER: 100, p.PRICE_GROWTH: 400}
TOP_UPS = {p.PRICE_TOP_UP: 50}


@dataclass
class Sub:
    business: UUID
    snap: SubscriptionSnapshot


@dataclass
class FakeEvents:
    inbox: dict[UUID, dict[str, Any]] = field(default_factory=dict)
    sessions: dict[UUID, tuple[UUID, str, str | None]] = field(default_factory=dict)
    subs: dict[str, Sub] = field(default_factory=dict)
    periods: dict[str, tuple[UUID, str]] = field(default_factory=dict)
    ledger: dict[str, tuple[UUID, int]] = field(default_factory=dict)
    session_txn: dict[str, UUID] = field(default_factory=dict)
    completed: set[UUID] = field(default_factory=set)
    requeued: list[tuple[UUID, int]] = field(default_factory=list)

    def add_event(self, payload: dict[str, Any], attempts: int = 0) -> UUID:
        inbox_id = uuid4()
        self.inbox[inbox_id] = {"payload": payload, "attempts": attempts, "outcome": None,
                                "error": None, "business": None}
        return inbox_id

    def add_session(self, business: UUID, kind: str, price: str | None = None,
                    txn: str | None = None) -> UUID:
        checkout = uuid4()
        self.sessions[checkout] = (business, kind, price)
        if txn:
            self.session_txn[txn] = business
        return checkout

    def credits(self, business: UUID) -> int:
        return sum(amount for owner, amount in self.ledger.values() if owner == business)

    async def claim(self, inbox_id: UUID) -> InboxRow | None:
        row = self.inbox.get(inbox_id)
        if row is None or row["outcome"] is not None:
            return None
        row["attempts"] += 1
        return InboxRow(inbox_id, row["payload"], row["attempts"])

    async def finish(self, inbox_id: UUID, outcome: str, business_id: UUID | None,
                     note: str | None) -> None:
        self.inbox[inbox_id].update(outcome=outcome, business=business_id, error=note)

    async def retry_later(self, inbox_id: UUID, error: str) -> None:
        self.inbox[inbox_id]["error"] = error

    async def pending(self, older_than_seconds: int, limit: int) -> list[tuple[UUID, int]]:
        return [(key, row["attempts"]) for key, row in self.inbox.items()
                if row["outcome"] is None][:limit]

    async def requeue(self, inbox_id: UUID, attempts: int) -> None:
        self.requeued.append((inbox_id, attempts))

    async def business_for_subscription(self, subscription_id: str) -> UUID | None:
        sub = self.subs.get(subscription_id)
        return sub.business if sub else None

    async def business_for_transaction(self, transaction_id: str) -> UUID | None:
        return self.session_txn.get(transaction_id)

    async def session_matches(self, business_id: UUID, checkout_id: UUID, kind: str,
                              price_id: str | None) -> bool:
        found = self.sessions.get(checkout_id)
        return found is not None and found[0] == business_id and found[1] == kind and (
            price_id is None or found[2] == price_id)

    async def complete_session(self, business_id: UUID, checkout_id: UUID,
                               transaction_id: str) -> None:
        self.completed.add(checkout_id)
        self.session_txn[transaction_id] = business_id

    async def apply_snapshot(self, business_id: UUID, snap: SubscriptionSnapshot) -> str:
        if snap.price_id not in PRICES:
            raise UnknownPrice(snap.price_id)
        current = self.subs.get(snap.id)
        if current and current.snap.updated_at >= snap.updated_at:
            return "stale"
        if current is None and snap.status != "canceled" and any(
                s.business == business_id and s.snap.status != "canceled"
                for s in self.subs.values()):
            return "conflict"
        self.subs[snap.id] = Sub(business_id, snap)
        return "applied"

    async def apply_period(self, business_id: UUID, work: PaidPeriod) -> bool:
        if work.transaction_id in self.periods:
            return False
        price = self.subs[work.subscription_id].snap.price_id
        self.periods[work.transaction_id] = (business_id, price)
        self.ledger[f"period:{work.transaction_id}"] = (business_id, PRICES[price])
        return True

    async def grant_top_up(self, business_id: UUID, transaction_id: str, price_id: str) -> bool:
        if price_id not in TOP_UPS:
            raise UnknownPrice(price_id)
        key = f"topup:{transaction_id}"
        if key in self.ledger:
            return False
        self.ledger[key] = (business_id, TOP_UPS[price_id])
        return True

    async def top_up_credits(self, business_id: UUID, transaction_id: str) -> int:
        found = self.ledger.get(f"topup:{transaction_id}")
        return found[1] if found and found[0] == business_id else 0

    async def correct_top_up(self, business_id: UUID, adjustment_id: str, credits: int) -> int:
        key = f"refund:{adjustment_id}"
        if key in self.ledger:
            return 0
        removed = min(credits, max(self.credits(business_id), 0))
        if removed:
            self.ledger[key] = (business_id, -removed)
        return removed

    async def open_subscriptions(self) -> list[tuple[UUID, str]]:
        return [(s.business, key) for key, s in self.subs.items() if s.snap.status != "canceled"]


@dataclass
class FakePaddle:
    subscriptions: dict[str, dict[str, Any]] = field(default_factory=dict)
    transactions: list[dict[str, Any]] = field(default_factory=list)
    down: bool = False
    created: list[tuple[str, str, dict[str, str]]] = field(default_factory=list)
    customers: dict[str, str] = field(default_factory=dict)
    changes: list[tuple[str, str, bool]] = field(default_factory=list)
    change_refusal: str | None = None
    # The answer to a plan change never arrives, though Paddle may have applied it.
    lose_answer: bool = False
    apply_lost: bool = False

    async def find_or_create_customer(self, email: str, name: str | None) -> str:
        self._check()
        return self.customers.setdefault(email.lower(), f"ctm_{len(self.customers) + 1:02d}")

    async def create_transaction(self, customer_id: str, price_id: str,
                                 custom_data: dict[str, str]) -> str:
        self._check()
        self.created.append((customer_id, price_id, custom_data))
        return f"txn_{len(self.created):02d}"

    async def get_subscription(self, subscription_id: str) -> dict[str, Any]:
        self._check()
        if subscription_id not in self.subscriptions:
            raise PaddleRejected("entity_not_found", 404)
        return self.subscriptions[subscription_id]

    async def preview_change(self, subscription_id: str, price_id: str,
                             charge: bool) -> dict[str, Any]:
        self._check()
        totals = {"grand_total": "1500", "currency_code": "USD"}
        return {"immediate_transaction": {"details": {"totals": totals}} if charge else None}

    async def change_plan(self, subscription_id: str, price_id: str,
                          charge: bool) -> dict[str, Any]:
        self._check()
        if self.change_refusal:
            raise PaddleRejected(self.change_refusal, 400)
        self.changes.append((subscription_id, price_id, charge))
        if self.lose_answer and not self.apply_lost:
            raise PaddleUnavailable("ReadTimeout")
        self.subscriptions[subscription_id]["items"][0]["price"]["id"] = price_id
        if self.lose_answer:
            raise PaddleUnavailable("ReadTimeout")
        return self.subscriptions[subscription_id]

    async def portal_url(self, customer_id: str, subscription_ids: list[str]) -> str:
        self._check()
        return f"https://sandbox-customer-portal.paddle.com/{customer_id}"

    async def completed_transactions(self, since: datetime) -> list[dict[str, Any]]:
        self._check()
        return self.transactions

    def _check(self) -> None:
        if self.down:
            raise PaddleUnavailable("http_503", 503)


@dataclass
class FakeBillingStore:
    """The API's billing records for one business at a time."""

    items: list[Any] = field(default_factory=list)
    summary: Any = None
    customer_id: str | None = None
    sessions: dict[UUID, dict[str, Any]] = field(default_factory=dict)
    busy: bool = False
    upgrade_gain: int = 0

    async def catalog(self) -> list[Any]:
        return self.items

    async def subscription(self, member: Any) -> Any:
        return self.summary

    async def upgrade_credits(self, member: Any, plan: Any) -> int:
        return self.upgrade_gain

    async def reusable_session(self, member: Any, plan: Any) -> Any:
        from adaura.adapters.billing_accounts import Session

        for key, row in self.sessions.items():
            if row["plan"] == plan.code and row["status"] == "open" and row["txn"]:
                return Session(key, plan.code, plan.kind, row["txn"])
        return None

    async def open_session(self, member: Any, plan: Any) -> UUID:
        from adaura.adapters.billing_accounts import CheckoutBusy

        if self.busy:
            raise CheckoutBusy
        for row in self.sessions.values():
            if row["kind"] == plan.kind and row["status"] == "open":
                row["status"] = "expired"
        key = uuid4()
        self.sessions[key] = {"plan": plan.code, "kind": plan.kind, "status": "open",
                              "txn": None}
        return key

    async def attach_transaction(self, member: Any, session_id: UUID, txn: str) -> None:
        self.sessions[session_id]["txn"] = txn

    async def abandon_session(self, member: Any, session_id: UUID) -> None:
        self.sessions[session_id]["status"] = "expired"

    async def customer(self, member: Any) -> str | None:
        return self.customer_id

    async def save_customer(self, member: Any, customer_id: str) -> str:
        self.customer_id = self.customer_id or customer_id
        return self.customer_id
