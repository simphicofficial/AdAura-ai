"""Owner billing actions: start a subscription or top-up checkout and open the portal
(FR-129, FR-134, FR-139, D52).

The server chooses the Paddle price from the catalog and writes the checkout session before
Paddle sees anything; the browser receives only a transaction ID to open Paddle's overlay. A
browser return grants nothing: credits and plans change only from verified webhooks.
"""

import logging
from dataclasses import dataclass

from adaura.adapters.billing_accounts import BillingStore, CatalogItem, CheckoutBusy, Kind
from adaura.adapters.paddle import PaddleBilling, PaddleError, PaddleRejected
from adaura.adapters.team import TeamStore
from adaura.adapters.tenancy import Member
from adaura.api.errors import ApiError
from adaura.domain.billing.paddle_events import BUSINESS_KEY, CHECKOUT_KEY

log = logging.getLogger("adaura.billing")
UNAVAILABLE = "Billing is not available right now. Try again in a moment."


@dataclass(frozen=True)
class CheckoutStarted:
    checkout_id: str
    transaction_id: str
    plan_code: str
    kind: Kind


def unavailable(error: PaddleError) -> ApiError:
    # A refusal means our request or configuration is wrong; it is logged by its code only.
    level = logging.ERROR if isinstance(error, PaddleRejected) else logging.WARNING
    log.log(level, "paddle_call_failed code=%s status=%s", error.code, error.status)
    return ApiError(503, "billing_unavailable", UNAVAILABLE, {"Retry-After": "5"})


async def start_checkout(store: BillingStore, paddle: PaddleBilling, team: TeamStore,
                         member: Member, code: str, kind: Kind) -> CheckoutStarted:
    plan = await catalog_item(store, code, kind)
    open_subscription = await store.subscription(member)
    if kind == "subscription" and open_subscription is not None:
        raise ApiError(409, "subscription_exists",
                       "This business already has a plan. Change it on the Billing screen.")
    if kind == "top_up" and open_subscription is None:
        raise ApiError(409, "no_subscription", "Choose a plan before buying extra credits.")
    reusable = await store.reusable_session(member, plan)
    if reusable is not None and reusable.paddle_transaction_id:
        return CheckoutStarted(str(reusable.id), reusable.paddle_transaction_id, code, kind)
    try:
        session = await store.open_session(member, plan)
    except CheckoutBusy as error:
        raise ApiError(409, "checkout_in_progress", "A checkout is already being prepared.",
                       {"Retry-After": "2"}) from error
    try:
        customer = await ensure_customer(store, paddle, team, member)
        transaction = await paddle.create_transaction(customer, plan.paddle_price_id, {
            BUSINESS_KEY: str(member.business_id), CHECKOUT_KEY: str(session)})
    except (PaddleError, ApiError) as error:
        await store.abandon_session(member, session)
        if isinstance(error, PaddleError):
            raise unavailable(error) from error
        raise
    await store.attach_transaction(member, session, transaction)
    return CheckoutStarted(str(session), transaction, code, kind)


async def portal_url(store: BillingStore, paddle: PaddleBilling, member: Member) -> str:
    customer = await store.customer(member)
    if customer is None:
        raise ApiError(409, "no_billing_account", "This business has not bought anything yet.")
    subscription = await store.subscription(member)
    scope = [subscription.paddle_subscription_id] if subscription else []
    try:
        return await paddle.portal_url(customer, scope)
    except PaddleError as error:
        raise unavailable(error) from error


async def ensure_customer(store: BillingStore, paddle: PaddleBilling, team: TeamStore,
                          member: Member) -> str:
    known = await store.customer(member)
    if known is not None:
        return known
    profile = await team.profile(member)
    if not profile.email:
        raise ApiError(409, "owner_email_missing",
                       "Add an email address to your account before paying.")
    found = await paddle.find_or_create_customer(profile.email, profile.business_name)
    return await store.save_customer(member, found)


async def catalog_item(store: BillingStore, code: str, kind: Kind) -> CatalogItem:
    for item in await store.catalog():
        if item.code == code and item.kind == kind:
            return item
    raise ApiError(404, "plan_not_found", "That plan is not on sale.")
