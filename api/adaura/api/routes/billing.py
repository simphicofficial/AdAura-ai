"""Billing: the catalog, usage with upgrade advice, the price of a paid action (D40), and the
Owner's checkout, top-up, plan changes and portal handoffs (FR-128 to FR-140, D52).

Checkout, top-up and portal stay open while the business is read-only: they are how the Owner
recovers billing (D24, D52). A plan change then answers ``payment_needed``. Nothing here grants
credits; only verified webhooks do.
"""

from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from adaura.adapters.billing_accounts import BillingStore, CatalogItem, SubscriptionSummary
from adaura.adapters.entitlements import EntitlementStore
from adaura.adapters.paddle import PaddleBilling
from adaura.adapters.quotes import QuoteStore
from adaura.adapters.tenancy import Member
from adaura.api import billing_changes
from adaura.api.billing_checkout import portal_url, start_checkout
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import OWNERS, READS, WRITES, run_idempotent
from adaura.api.errors import ApiError
from adaura.api.paid import QuoteOut, quote_out
from adaura.api.routes.workspace import UsageOut, usage_out
from adaura.domain.billing.capacity import Tier, advise
from adaura.domain.billing.plan_change import ChangeKind

router = APIRouter(prefix="/v1", tags=["billing"])

CurrentMember = Annotated[Member, Depends(current_member)]
# Every member of ``adapters.quotes.QUOTABLE``; a unit test keeps the two the same.
QuotableOperation = Literal[
    "model.generate", "fitting.generate", "creative.item_regenerate",
    "creative.copy_regenerate", "creative.item_edit",
]
CODE = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9_]+$")


def _need(request: Request, name: str) -> Any:
    value = getattr(request.app.state, name, None)
    if value is None:
        raise ApiError(503, "billing_unavailable", "Billing is not available right now.")
    return value


class CatalogPlanOut(BaseModel):
    code: str
    name: str
    kind: Literal["subscription", "top_up"]
    price_minor: int | None
    currency: str | None
    monthly_credits: int
    top_up_credits: int
    campaign_slots: int | None
    connected_accounts: int | None
    tier_rank: int | None


class CatalogOut(BaseModel):
    plans: list[CatalogPlanOut]


class WaitingPlanOut(BaseModel):
    """A smaller plan that starts at the renewal. Until then the paid plan stays."""

    code: str
    name: str
    starts_at: datetime | None


class SubscriptionOut(BaseModel):
    status: Literal["trialing", "active", "past_due", "paused", "canceled"]
    current_period_end: datetime | None
    next_billed_at: datetime | None
    scheduled_change: Literal["cancel", "pause", "resume"] | None
    scheduled_change_at: datetime | None
    renewal_failed_at: datetime | None
    waiting_plan: WaitingPlanOut | None


class UpgradeOut(BaseModel):
    kind: Literal["none", "next", "highest", "subscribe"]
    plan_code: str | None
    reached: list[Literal["campaign_slots", "connected_accounts", "credits"]]


class BillingUsageOut(UsageOut):
    subscription: SubscriptionOut | None
    upgrade: UpgradeOut


class CheckoutIn(BaseModel):
    plan_code: str = CODE


class TopUpIn(BaseModel):
    code: str = CODE


class CheckoutOut(BaseModel):
    checkout_id: str
    transaction_id: str
    plan_code: str
    kind: Literal["subscription", "top_up"]


class PlanChangeOut(BaseModel):
    kind: ChangeKind
    plan_code: str
    plan_name: str
    # When the plan starts; null means now.
    starts_at: datetime | None
    # Paddle's own amount, tax included.
    due_now_minor: int
    currency: str | None
    price_minor: int | None
    monthly_credits: int
    credits_added: int
    renews_at: datetime | None
    # Limits of the chosen plan that are already exceeded: nothing is removed, nothing new fits.
    over_limits: list[Literal["campaign_slots", "connected_accounts"]]


class PlanChangeIn(BaseModel):
    plan_code: str = CODE
    # The kind the Owner was shown, so a free change can never become a charge.
    kind: ChangeKind


class PlanChangedOut(BaseModel):
    kind: ChangeKind
    plan_code: str
    starts_at: datetime | None


class PortalOut(BaseModel):
    url: str


class RateOut(BaseModel):
    operation: str
    credits: int
    rate_version: int


class RatesOut(BaseModel):
    rates: list[RateOut]


def _plan_out(item: CatalogItem) -> CatalogPlanOut:
    return CatalogPlanOut(**{name: getattr(item, name) for name in CatalogPlanOut.model_fields})


def _tiers(items: list[CatalogItem]) -> list[Tier]:
    return [Tier(i.code, i.name, i.tier_rank or 0, i.monthly_credits, i.campaign_slots or 0,
                 i.connected_accounts or 0) for i in items if i.kind == "subscription"]


def _waiting(summary: SubscriptionSummary) -> WaitingPlanOut | None:
    # A scheduled cancellation ends the plan at the same date, so nothing starts after it.
    if summary.plan_code == summary.paid_plan_code or summary.scheduled_change == "cancel":
        return None
    return WaitingPlanOut(code=summary.plan_code, name=summary.plan_name,
                          starts_at=summary.current_period_end)


async def _plan_change(request: Request, member: Member, code: str) -> billing_changes.Change:
    return await billing_changes.resolve(_need(request, "billing"), _need(request, "paddle"),
                                         _need(request, "entitlements"), member, code)


@router.get("/billing/plans", response_model=CatalogOut, dependencies=READS)
async def list_billing_plans(request: Request, member: CurrentMember) -> CatalogOut:
    store: BillingStore = _need(request, "billing")
    return CatalogOut(plans=[_plan_out(item) for item in await store.catalog()])


@router.get("/billing/usage", response_model=BillingUsageOut, dependencies=READS)
async def get_billing_usage(request: Request, member: CurrentMember) -> BillingUsageOut:
    """Plan, limits, credits, the subscription's renewal and status, and what to buy next
    when a limit is reached (FR-136, FR-140)."""
    entitlements: EntitlementStore = _need(request, "entitlements")
    usage = await entitlements.usage(member)
    store: BillingStore | None = getattr(request.app.state, "billing", None)
    summary = await store.subscription(member) if store else None
    catalog = await store.catalog() if store else []
    advice = advise(_tiers(catalog), usage.entitlement.plan_code, usage.campaign_slots_used,
                    usage.connected_accounts_used, usage.monthly_credits + usage.top_up_credits)
    return BillingUsageOut(
        **usage_out(usage).model_dump(),
        subscription=SubscriptionOut(
            status=summary.status, current_period_end=summary.current_period_end,  # type: ignore[arg-type]
            next_billed_at=summary.next_billed_at,
            scheduled_change=summary.scheduled_change,  # type: ignore[arg-type]
            scheduled_change_at=summary.scheduled_change_at,
            renewal_failed_at=summary.renewal_failed_at,
            waiting_plan=_waiting(summary),
        ) if summary else None,
        upgrade=UpgradeOut(kind=advice.kind, plan_code=advice.tier.code if advice.tier else None,
                           reached=list(advice.reached)),  # type: ignore[arg-type]
    )


@router.post("/billing/checkout", response_model=CheckoutOut, status_code=201,
             dependencies=WRITES + OWNERS)
async def start_billing_checkout(request: Request, member: CurrentMember,
                                 body: CheckoutIn) -> Any:
    """A Paddle transaction for a plan, to open in Paddle's checkout overlay (FR-129)."""
    async def handler() -> tuple[int, CheckoutOut]:
        started = await start_checkout(_need(request, "billing"), _need(request, "paddle"),
                                       _need(request, "team"), member, body.plan_code,
                                       "subscription")
        return 201, CheckoutOut(**started.__dict__)

    return await run_idempotent(request, member, "billing.checkout", body, handler)


@router.post("/billing/top-ups", response_model=CheckoutOut, status_code=201,
             dependencies=WRITES + OWNERS)
async def start_billing_top_up(request: Request, member: CurrentMember, body: TopUpIn) -> Any:
    """A Paddle transaction for one-time credits, which never expire (FR-134)."""
    async def handler() -> tuple[int, CheckoutOut]:
        started = await start_checkout(_need(request, "billing"), _need(request, "paddle"),
                                       _need(request, "team"), member, body.code, "top_up")
        return 201, CheckoutOut(**started.__dict__)

    return await run_idempotent(request, member, "billing.top_up", body, handler)


@router.get("/billing/plan-change", response_model=PlanChangeOut, dependencies=READS + OWNERS)
async def preview_plan_change(request: Request, member: CurrentMember,
                              plan_code: Annotated[str, Query(min_length=1, max_length=64,
                                                              pattern=r"^[a-z0-9_]+$")]
                              ) -> PlanChangeOut:
    """What switching to a plan costs and changes, before the Owner confirms (FR-139)."""
    change = await _plan_change(request, member, plan_code)
    shown = await billing_changes.preview(_need(request, "billing"), _need(request, "paddle"),
                                          member, change)
    plan = change.target
    return PlanChangeOut(
        kind=change.kind, plan_code=plan.code, plan_name=plan.name, starts_at=change.starts_at,
        due_now_minor=shown.due_now_minor, currency=shown.currency, price_minor=plan.price_minor,
        monthly_credits=plan.monthly_credits, credits_added=shown.credits_added,
        renews_at=change.current.next_billed_at or change.current.current_period_end,
        over_limits=change.over_limits)  # type: ignore[arg-type]


@router.post("/billing/plan-change", response_model=PlanChangedOut, dependencies=WRITES + OWNERS)
async def change_plan(request: Request, member: CurrentMember, body: PlanChangeIn) -> Any:
    """Switch the plan at Paddle (FR-139). The webhook that follows changes the business."""
    async def handler() -> tuple[int, PlanChangedOut]:
        change = await _plan_change(request, member, body.plan_code)
        await billing_changes.apply(_need(request, "paddle"), change, body.kind)
        return 200, PlanChangedOut(kind=change.kind, plan_code=change.target.code,
                                   starts_at=change.starts_at)

    return await run_idempotent(request, member, "billing.plan_change", body, handler)


@router.post("/billing/portal", response_model=PortalOut, dependencies=WRITES + OWNERS)
async def open_billing_portal(request: Request, member: CurrentMember) -> PortalOut:
    """A short-lived Paddle portal link for this business's subscription (FR-139)."""
    paddle: PaddleBilling = _need(request, "paddle")
    return PortalOut(url=await portal_url(_need(request, "billing"), paddle, member))


@router.get("/billing/rates", response_model=RatesOut, dependencies=READS)
async def list_billing_rates(request: Request, member: CurrentMember) -> RatesOut:
    """What each paid action costs now, from the same rates a hold uses. A rate of 0 is free."""
    store: QuoteStore = _need(request, "quotes")
    return RatesOut(rates=[RateOut(operation=r.operation, credits=r.credits,
                                   rate_version=r.rate_version)
                           for r in await store.rates(member)])


@router.get("/billing/quote", response_model=QuoteOut, dependencies=READS)
async def get_quote(request: Request, member: CurrentMember,
                    operation: QuotableOperation) -> QuoteOut:
    """What one operation costs now, the rate version to send with the request, and whether
    the business's available credits cover it."""
    store: QuoteStore | None = getattr(request.app.state, "quotes", None)
    if store is None:
        raise ApiError(503, "billing_unavailable", "Billing is not available right now.")
    return quote_out(await store.quote(member, operation))
