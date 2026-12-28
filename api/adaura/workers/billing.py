"""Apply Paddle events to subscriptions and credits (FR-130, FR-134, FR-137, FR-138, D52).

``process_event`` runs once per inbox row on the batch pool; ``sweep`` re-queues rows whose
wakeup was lost; ``reconcile`` reads every open subscription and the last days' completed
transactions back from Paddle, so a lost webhook is repaired within a day.

Outcomes kept on the inbox row: ``applied``, ``ignored`` (nothing to do or already done),
``unmatched`` (no checkout of this business: nothing granted), ``conflict`` (the business
already has another open subscription) and ``failed`` (after the last attempt).
"""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from psycopg import OperationalError

from adaura.adapters.billing_events import BillingEvents, UnknownPrice
from adaura.adapters.paddle import PaddleBilling, PaddleError, PaddleRejected
from adaura.domain.billing.paddle_events import (
    CustomData,
    Ignore,
    MalformedEntity,
    PaidPeriod,
    RefreshSubscription,
    Refund,
    TopUp,
    Work,
    parse_subscription,
    plan_work,
)

log = logging.getLogger("adaura.billing")
# Failures worth another attempt: Paddle unreachable, the network or the database.
TRANSIENT = (PaddleError, OSError, OperationalError)
MAX_ATTEMPTS = 5
SWEEP_AFTER_SECONDS = 120
RECONCILE_DAYS = 3

Result = tuple[str, UUID | None, str | None]


async def process_event(events: BillingEvents, paddle: PaddleBilling, inbox_id: UUID) -> str:
    row = await events.claim(inbox_id)
    if row is None:
        return "skipped"
    try:
        outcome, business, note = await apply(events, paddle, plan_work(row.payload))
    except TRANSIENT as error:
        # Transient: Paddle or the database could not answer. The sweep tries again.
        reason = f"{type(error).__name__}: {getattr(error, 'code', '')}".strip(": ")
        if row.attempts >= MAX_ATTEMPTS:
            log.error("paddle_event_failed inbox_id=%s reason=%s", inbox_id, reason)
            await events.finish(inbox_id, "failed", None, reason)
            return "failed"
        await events.retry_later(inbox_id, reason)
        return "retry"
    if outcome in ("unmatched", "conflict"):
        log.error("paddle_event_%s inbox_id=%s note=%s", outcome, inbox_id, note)
    await events.finish(inbox_id, outcome, business, note)
    return outcome


async def apply(events: BillingEvents, paddle: PaddleBilling, work: Work) -> Result:
    match work:
        case Ignore(reason):
            return "ignored", None, reason
        case RefreshSubscription(subscription_id):
            return await refresh(events, paddle, subscription_id)
        case PaidPeriod():
            return await paid_period(events, paddle, work)
        case TopUp():
            return await top_up(events, work)
        case Refund():
            return await refund(events, work)
    raise AssertionError(work)  # pragma: no cover - every kind of work is matched above


async def refresh(events: BillingEvents, paddle: PaddleBilling, subscription_id: str) -> Result:
    """Apply Paddle's current view of the subscription. A subscription seen for the first
    time must name a subscription checkout of the business it claims."""
    try:
        snap = parse_subscription(await paddle.get_subscription(subscription_id))
    except MalformedEntity as error:
        return "ignored", None, str(error)
    except PaddleRejected as error:
        if error.status != 404:
            raise  # a refused key or request: kept for retry while an operator fixes it
        # Paddle has no such subscription (a sandbox simulation's sample ID, for example):
        # retrying cannot change that, so it is not AdAura's to apply.
        return "unmatched", None, f"subscription {subscription_id} not found at Paddle"
    business = await events.business_for_subscription(subscription_id)
    if business is None:
        if not await _matches(events, snap.hint, "subscription", None):
            return "unmatched", None, f"subscription {subscription_id}"
        assert snap.hint is not None
        business = snap.hint.business_id
    try:
        result = await events.apply_snapshot(business, snap)
    except UnknownPrice as error:
        return "unmatched", business, f"price {error}"
    if result == "conflict":
        return "conflict", business, f"second open subscription {subscription_id}"
    return ("applied" if result == "applied" else "ignored"), business, result


async def paid_period(events: BillingEvents, paddle: PaddleBilling, work: PaidPeriod) -> Result:
    """Paddle does not promise an order, so a payment can arrive before the event that created
    the subscription or changed its plan. Read the subscription first: the month is then opened
    at the plan it was paid for. A known business that has paid is granted its credits even when
    the readback says nothing new; a price AdAura does not sell is reported by its own event."""
    outcome, found, note = await refresh(events, paddle, work.subscription_id)
    business = await events.business_for_subscription(work.subscription_id)
    if business is None:
        outcome = outcome if outcome in ("unmatched", "conflict") else "unmatched"
        return outcome, found, note or f"subscription {work.subscription_id}"
    granted = await events.apply_period(business, work)
    if work.hint is not None and work.hint.business_id == business:
        await events.complete_session(business, work.hint.checkout_id, work.transaction_id)
    return ("applied" if granted else "ignored"), business, work.transaction_id


async def top_up(events: BillingEvents, work: TopUp) -> Result:
    if not await _matches(events, work.hint, "top_up", work.price_id):
        return "unmatched", None, f"transaction {work.transaction_id}"
    assert work.hint is not None
    business = work.hint.business_id
    try:
        granted = await events.grant_top_up(business, work.transaction_id, work.price_id)
    except UnknownPrice as error:
        return "unmatched", business, f"price {error}"
    await events.complete_session(business, work.hint.checkout_id, work.transaction_id)
    return ("applied" if granted else "ignored"), business, work.transaction_id


async def refund(events: BillingEvents, work: Refund) -> Result:
    """Only a top-up's credits are taken back; a refunded plan payment changes no credits."""
    business = await events.business_for_transaction(work.transaction_id)
    if business is None:
        return "ignored", None, "refund of an unknown transaction"
    credits = await events.top_up_credits(business, work.transaction_id)
    if credits <= 0:
        return "ignored", business, "refund of a plan payment"
    removed = await events.correct_top_up(business, work.adjustment_id, credits)
    if removed < credits:
        log.warning("top_up_refund_shortfall business_id=%s adjustment=%s spent=%s",
                    business, work.adjustment_id, credits - removed)
    return "applied", business, f"removed {removed} of {credits}"


async def _matches(events: BillingEvents, hint: CustomData | None, kind: str,
                   price_id: str | None) -> bool:
    return hint is not None and await events.session_matches(
        hint.business_id, hint.checkout_id, kind, price_id)


async def sweep(events: BillingEvents, limit: int = 100) -> dict[str, int]:
    """Re-queue events whose processing was never confirmed (a lost Redis wakeup or a
    transient failure). After the last attempt the row ends as ``failed``."""
    requeued = failed = 0
    for inbox_id, attempts in await events.pending(SWEEP_AFTER_SECONDS, limit):
        if attempts >= MAX_ATTEMPTS:
            log.error("paddle_event_failed inbox_id=%s attempts=%s", inbox_id, attempts)
            await events.finish(inbox_id, "failed", None, "attempts exhausted")
            failed += 1
        else:
            await events.requeue(inbox_id, attempts)
            requeued += 1
    return {"requeued": requeued, "failed": failed}


async def reconcile(events: BillingEvents, paddle: PaddleBilling,
                    now: datetime | None = None) -> dict[str, int]:
    """Daily readback (FR-137): every open subscription, then the completed transactions of
    the last days. Both paths are idempotent, so repairs never grant twice."""
    counts = {"subscriptions": 0, "transactions": 0, "errors": 0}
    for _, subscription_id in await events.open_subscriptions():
        counts["subscriptions"] += await _safely(counts, refresh(events, paddle, subscription_id))
    since = (now or datetime.now(UTC)) - timedelta(days=RECONCILE_DAYS)
    try:
        transactions = await paddle.completed_transactions(since)
    except PaddleError as error:
        log.warning("paddle_reconcile_unavailable code=%s", error.code)
        counts["errors"] += 1
        return counts
    for transaction in transactions:
        work = plan_work({"event_type": "transaction.completed", "data": transaction})
        if isinstance(work, (PaidPeriod, TopUp)):
            counts["transactions"] += await _safely(counts, apply(events, paddle, work))
    return counts


async def _safely(counts: dict[str, int], step: Any) -> int:
    try:
        await step
    except TRANSIENT as error:
        log.warning("paddle_reconcile_step_failed error=%s", type(error).__name__)
        counts["errors"] += 1
        return 0
    return 1
