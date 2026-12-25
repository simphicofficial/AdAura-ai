"""Preview and make a plan change for the Owner (FR-139, D52).

Paddle cannot schedule a plan change, so a downgrade moves the subscription to the smaller
price at once, unbilled, and the database keeps the paid plan until the month ends
(``adaura.effective_plan``). What must stay true:

- Paddle works out the money and ``adaura.upgrade_credits`` the credits; this module only shows
  them. Plans and credits change only from the verified webhook that follows.
- A change that can charge is sent to Paddle once. When its answer is lost, the subscription is
  read back instead of asking again.
- The Owner confirms a *kind* of change. If the month ended meanwhile and a free change would
  now charge, it is refused.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, get_args

from adaura.adapters.billing_accounts import BillingStore, CatalogItem, SubscriptionSummary
from adaura.adapters.entitlements import EntitlementStore
from adaura.adapters.paddle import PaddleBilling, PaddleError, PaddleRejected, PaddleUnavailable
from adaura.adapters.tenancy import Member
from adaura.api.billing_checkout import catalog_item, unavailable
from adaura.api.errors import ApiError
from adaura.domain.billing.entitlements import EntitlementSource
from adaura.domain.billing.plan_change import ChangeKind, CurrentPlan, Refusal, classify

# code -> (status, message). One table for our own refusals and Paddle's.
REFUSALS: dict[str, tuple[int, str]] = {
    "no_subscription": (409, "Choose a plan first."),
    "test_plan_active": (409, "This business has a test plan set by AdAura, so it can't switch"
                              " until that ends."),
    "plan_unchanged": (409, "That is already the plan you renew on."),
    "payment_needed": (409, "Update your payment method first, then switch plans."),
    "downgrade_waiting": (409, "A smaller plan is waiting to start. Keep your current plan first,"
                               " then upgrade."),
    "plan_ending": (409, "Your plan is set to end, so a smaller plan can't start after it."),
    "change_in_progress": (409, "Your last change is still being confirmed. Try again in a"
                                " minute."),
    "plan_change_outdated": (409, "Your billing month changed since this was shown. Check the"
                                  " new details."),
    "payment_declined": (402, "Your card was declined. Your plan has not changed. Update your"
                              " payment method and try again."),
    "too_close_to_renewal": (409, "Your plan renews very soon, so it can't change now. Try again"
                                  " after the renewal."),
}
PADDLE_REFUSALS = {
    "subscription_payment_declined": "payment_declined",
    "subscription_locked_renewal": "too_close_to_renewal",
    "subscription_update_transaction_balance_less_than_charge_limit": "too_close_to_renewal",
    "subscription_update_when_past_due": "payment_needed",
    "subscription_locked_pending_changes": "change_in_progress",
    "subscription_locked_processing": "change_in_progress",
    "subscription_payment_attempt_pending": "change_in_progress",
    "subscription_outstanding_transaction": "change_in_progress",
}


@dataclass(frozen=True)
class Change:
    kind: ChangeKind
    target: CatalogItem
    current: SubscriptionSummary
    over_limits: list[str]

    @property
    def charges(self) -> bool:
        return self.kind == "upgrade"

    @property
    def starts_at(self) -> datetime | None:
        """When a waiting plan starts; None means now."""
        return self.current.current_period_end if self.kind == "downgrade" else None


@dataclass(frozen=True)
class Preview:
    change: Change
    due_now_minor: int
    currency: str | None
    credits_added: int


def refuse(code: str) -> ApiError:
    status, message = REFUSALS[code]
    return ApiError(status, code, message)


def _explain(error: PaddleError) -> ApiError:
    known = PADDLE_REFUSALS.get(error.code) if isinstance(error, PaddleRejected) else None
    return refuse(known) if known else unavailable(error)


def _price_id(subscription: dict[str, Any]) -> str:
    return str(subscription["items"][0]["price"]["id"])


async def resolve(store: BillingStore, paddle: PaddleBilling, entitlements: EntitlementStore,
                  member: Member, code: str) -> Change:
    """The change this request is, or its refusal. Reads Paddle but changes nothing."""
    target = await catalog_item(store, code, "subscription")
    current = await store.subscription(member)
    if current is None:
        raise refuse("no_subscription")
    usage = await entitlements.usage(member)
    if usage.entitlement.source is EntitlementSource.OVERRIDE:
        raise refuse("test_plan_active")
    kind = classify(
        CurrentPlan(current.status, current.plan_code, current.paid_plan_code,
                    current.paid_tier_rank, current.scheduled_change is not None),
        target.code, target.tier_rank or 0)
    if kind in get_args(Refusal):
        raise refuse(kind)
    try:
        live = await paddle.get_subscription(current.paddle_subscription_id)
    except PaddleError as error:
        raise _explain(error) from error
    if _price_id(live) != current.paddle_price_id:
        raise refuse("change_in_progress")
    over = [name for name, used, limit in (
        ("campaign_slots", usage.campaign_slots_used, target.campaign_slots),
        ("connected_accounts", usage.connected_accounts_used, target.connected_accounts),
    ) if used > (limit or 0)]
    return Change(kind, target, current, over)  # type: ignore[arg-type]


async def preview(store: BillingStore, paddle: PaddleBilling, member: Member,
                  change: Change) -> Preview:
    if not change.charges:
        return Preview(change, 0, change.target.currency, 0)
    try:
        answer = await paddle.preview_change(change.current.paddle_subscription_id,
                                             change.target.paddle_price_id, True)
    except PaddleError as error:
        raise _explain(error) from error
    totals = answer["immediate_transaction"]["details"]["totals"]
    return Preview(change, int(totals["grand_total"]), str(totals["currency_code"]),
                   await store.upgrade_credits(member, change.target))


async def apply(paddle: PaddleBilling, change: Change, confirmed: ChangeKind) -> None:
    if change.kind != confirmed:
        raise refuse("plan_change_outdated")
    subscription, price = change.current.paddle_subscription_id, change.target.paddle_price_id
    try:
        try:
            await paddle.change_plan(subscription, price, change.charges)
        except PaddleUnavailable:
            if _price_id(await paddle.get_subscription(subscription)) != price:
                raise
    except PaddleError as error:
        raise _explain(error) from error
