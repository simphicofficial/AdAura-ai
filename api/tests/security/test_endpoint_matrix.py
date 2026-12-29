"""Endpoint security matrix (D18). Every route must declare who may call it, whether billing
read-only mode blocks it and which rate budget it spends. The test fails for a route with no
policy, a policy with no route, a declaration that does not match the code, or a route that
reads data before refusing a caller.
"""

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import Any, Literal
from uuid import uuid4

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import IdentityConfig, current_member
from adaura.api.dependencies.guards import writable_member
from adaura.api.main import ROUTERS, create_app
from adaura.domain.billing.entitlements import Entitlement, EntitlementSource, Usage, WriteMode
from adaura.domain.identity.roles import Capability, MemberRole, can
from adaura.domain.rate_limits import Bucket
from adaura.settings import ApiSettings

Auth = Literal["public", "member", "signature"]


@dataclass(frozen=True)
class Policy:
    auth: Auth
    capability: Capability | None = None
    writable: bool = False
    bucket: Bucket | None = None
    # Path or query IDs that must resolve inside the caller's business (404 otherwise).
    tenant_ids: tuple[str, ...] = ()


READ = Bucket.READ
WRITE = Bucket.WRITE
TEAM = Capability.MANAGE_TEAM_ACCOUNTS_BILLING
EDIT = Capability.EDIT_BRAND_AND_DRAFTS
APPROVE = Capability.APPROVE_PLAN_AND_CONTENT
# One item of one set of one campaign: every ID in a studio route is tenant-scoped.
ITEM = ("campaign_id", "set_id", "item_id")

ENDPOINT_POLICY: dict[str, Policy] = {
    "health": Policy("public"),
    "readiness": Policy("public"),
    "receive_clerk_webhook": Policy("signature"),
    "receive_paddle_webhook": Policy("signature"),
    "receive_resend_webhook": Policy("signature"),
    # The link in an email. Its 256-bit token is the permission (D56).
    "unsubscribe": Policy("public"),
    # Personal choices: every role, and in read-only mode too.
    "get_email_preferences": Policy("member", bucket=READ),
    "save_email_preferences": Policy("member", bucket=WRITE),
    "get_me": Policy("member", bucket=READ),
    "list_members": Policy("member", bucket=READ),
    "change_member_role": Policy("member", TEAM, bucket=WRITE, tenant_ids=("membership_id",)),
    "remove_member": Policy("member", TEAM, bucket=WRITE, tenant_ids=("membership_id",)),
    "list_invitations": Policy("member", TEAM, bucket=READ),
    "create_invitation": Policy("member", TEAM, writable=True, bucket=WRITE),
    "revoke_invitation": Policy("member", TEAM, bucket=WRITE, tenant_ids=("invitation_id",)),
    "get_brand": Policy("member", bucket=READ),
    "save_brand": Policy("member", EDIT, writable=True, bucket=WRITE),
    "list_references": Policy("member", bucket=READ),
    "save_references": Policy("member", EDIT, writable=True, bucket=WRITE),
    "retry_reference": Policy("member", EDIT, writable=True, bucket=WRITE,
                              tenant_ids=("reference_id",)),
    "create_upload_intent": Policy("member", EDIT, writable=True, bucket=WRITE),
    "complete_upload": Policy("member", EDIT, writable=True, bucket=WRITE,
                              tenant_ids=("asset_id",)),
    "list_assets": Policy("member", bucket=READ),
    "get_asset": Policy("member", bucket=READ, tenant_ids=("asset_id",)),
    "view_asset": Policy("member", bucket=READ, tenant_ids=("asset_id",)),
    "get_creative_input": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "save_creative_input": Policy("member", EDIT, writable=True, bucket=WRITE,
                                  tenant_ids=("campaign_id",)),
    "get_model_consent": Policy("member", bucket=READ),
    "upload_model": Policy("member", EDIT, writable=True, bucket=WRITE),
    "generate_model": Policy("member", EDIT, writable=True, bucket=Bucket.GENERATION),
    "list_models": Policy("member", bucket=READ),
    "get_model": Policy("member", bucket=READ, tenant_ids=("model_id",)),
    "archive_model": Policy("member", EDIT, writable=True, bucket=WRITE,
                            tenant_ids=("model_id",)),
    "select_campaign_model": Policy("member", EDIT, writable=True, bucket=WRITE,
                                    tenant_ids=("campaign_id",)),
    "request_fitting": Policy("member", EDIT, writable=True, bucket=Bucket.GENERATION,
                              tenant_ids=("campaign_id",)),
    "list_fittings": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "decide_fitting": Policy("member", APPROVE, writable=True, bucket=Bucket.DECISION,
                             tenant_ids=("campaign_id", "fitting_id")),
    "get_quote": Policy("member", bucket=READ),
    "quote_generation": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "request_generation": Policy("member", EDIT, writable=True, bucket=Bucket.GENERATION,
                                 tenant_ids=("campaign_id",)),
    "list_generations": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "get_generation": Policy("member", bucket=READ, tenant_ids=("campaign_id", "set_id")),
    "retry_missing_generation": Policy("member", EDIT, writable=True,
                                       bucket=Bucket.GENERATION,
                                       tenant_ids=("campaign_id", "set_id")),
    **{name: Policy("member", EDIT, writable=True, bucket=Bucket.GENERATION, tenant_ids=ITEM)
       for name in ("regenerate_item", "instruct_item")},
    **{name: Policy("member", EDIT, writable=True, bucket=Bucket.FREE_EDIT, tenant_ids=ITEM)
       for name in ("crop_item", "add_item_overlay", "restore_item", "edit_item")},
    "get_item_history": Policy("member", bucket=READ, tenant_ids=ITEM),
    "get_content_history": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "list_reviews": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "review_again": Policy("member", EDIT, writable=True, bucket=Bucket.FREE_EDIT,
                           tenant_ids=("campaign_id",)),
    # Accepting starts a paid action, so the route is limited like one.
    "decide_recommendation": Policy("member", EDIT, writable=True, bucket=Bucket.GENERATION,
                                    tenant_ids=("campaign_id", "review_id")),
    "get_selection": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "put_selection": Policy("member", EDIT, writable=True, bucket=Bucket.FREE_EDIT,
                            tenant_ids=("campaign_id",)),
    "create_campaign": Policy("member", EDIT, writable=True, bucket=WRITE),
    "list_campaigns": Policy("member", bucket=READ),
    "get_campaign_prefill": Policy("member", EDIT, bucket=READ),
    "get_campaign": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "update_campaign": Policy("member", EDIT, writable=True, bucket=WRITE,
                              tenant_ids=("campaign_id",)),
    "get_campaign_deletion": Policy("member", EDIT, bucket=READ, tenant_ids=("campaign_id",)),
    "delete_campaign": Policy("member", EDIT, writable=True, bucket=WRITE,
                              tenant_ids=("campaign_id",)),
    "start_plan": Policy("member", EDIT, writable=True, bucket=Bucket.GENERATION,
                         tenant_ids=("campaign_id",)),
    "list_plans": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "get_plan": Policy("member", bucket=READ, tenant_ids=("campaign_id",)),
    "edit_plan": Policy("member", EDIT, writable=True, bucket=WRITE, tenant_ids=("campaign_id",)),
    "record_decision": Policy("member", APPROVE, writable=True, bucket=Bucket.DECISION,
                              tenant_ids=("campaign_id",)),
    "get_business_settings": Policy("member", bucket=READ),
    "update_business_settings": Policy("member", TEAM, writable=True, bucket=WRITE),
    "list_occasions": Policy("member", bucket=READ),
    "create_occasion": Policy("member", EDIT, writable=True, bucket=WRITE),
    "delete_occasion": Policy("member", EDIT, writable=True, bucket=WRITE,
                              tenant_ids=("occasion_id",)),
    "set_occasion_override": Policy("member", EDIT, writable=True, bucket=WRITE,
                                    tenant_ids=("occasion_id",)),
    "clear_occasion_override": Policy("member", EDIT, writable=True, bucket=WRITE,
                                      tenant_ids=("occasion_id",)),
    "get_job": Policy("member", bucket=READ, tenant_ids=("job_id",)),
    "get_workspace": Policy("member", bucket=READ),
    "get_billing_usage": Policy("member", bucket=READ),
    "list_billing_plans": Policy("member", bucket=READ),
    "list_billing_rates": Policy("member", bucket=READ),
    # Billing recovery (D24, D52): open to the Owner while the business is read-only.
    "start_billing_checkout": Policy("member", TEAM, bucket=WRITE),
    "start_billing_top_up": Policy("member", TEAM, bucket=WRITE),
    "open_billing_portal": Policy("member", TEAM, bucket=WRITE),
    "preview_plan_change": Policy("member", TEAM, bucket=READ),
    "change_plan": Policy("member", TEAM, bucket=WRITE),
    "list_notifications": Policy("member", bucket=READ),
    "mark_notification_read": Policy("member", bucket=WRITE, tenant_ids=("notification_id",)),
    "get_events": Policy("member", bucket=Bucket.EVENTS),
}


def routes() -> list[APIRoute]:
    return [r for router in ROUTERS for r in router.routes if isinstance(r, APIRoute)]


def calls(route: APIRoute) -> Iterator[Callable[..., Any]]:
    stack = list(route.dependant.dependencies)
    while stack:
        dependency = stack.pop()
        if dependency.call is not None:
            yield dependency.call
        stack.extend(dependency.dependencies)


def test_every_route_has_exactly_one_policy() -> None:
    names = [r.name for r in routes()]
    assert len(names) == len(set(names))
    assert set(names) == set(ENDPOINT_POLICY), "add or remove ENDPOINT_POLICY entries"


@pytest.mark.parametrize("route", routes(), ids=lambda r: r.name)
def test_declared_guards_match_the_policy(route: APIRoute) -> None:
    policy = ENDPOINT_POLICY[route.name]
    found = list(calls(route))
    assert (current_member in found) == (policy.auth == "member")
    assert (writable_member in found) == policy.writable
    capabilities = {getattr(c, "capability", None) for c in found} - {None}
    assert capabilities == ({policy.capability} if policy.capability else set())
    buckets = {c.__name__.removeprefix("rate_limited_") for c in found
               if c.__name__.startswith("rate_limited_")}
    assert buckets == ({policy.bucket.value} if policy.bucket else set())
    for name in policy.tenant_ids:
        assert f"{{{name}}}" in route.path or name in {p.name for p in route.dependant.query_params}


class Tripwire:
    """Stands in for every store: any use means a handler touched data before refusing."""

    def __getattr__(self, name: str) -> Any:
        async def touched(*args: Any, **kwargs: Any) -> Any:
            raise AssertionError(f"store method {name} called")
        return touched


class ReadOnly:
    async def current(self, member: Member) -> Entitlement:
        return Entitlement("p", "P", 1, 1, WriteMode.READ_ONLY, EntitlementSource.SUBSCRIPTION)

    async def usage(self, member: Member) -> Usage:
        raise AssertionError("usage read")


STORES = ("members", "team", "brand", "campaigns", "occasions", "plans", "references", "assets",
          "jobs", "models", "fittings", "quotes", "generations", "studio", "reviews",
          "selections",
          "invitations", "notifications", "events", "idempotency", "clerk_directory", "clerk_inbox",
          "billing", "paddle", "paddle_inbox")


def client_for(role: MemberRole | None, read_only: bool = False) -> TestClient:
    app = create_app(ApiSettings(_env_file=None))  # type: ignore[call-arg]
    # No lifespan: the app keeps exactly the state set here, with no network clients.
    client = TestClient(app, raise_server_exceptions=False)
    for name in STORES:
        setattr(app.state, name, Tripwire())
    app.state.rate_limiter = None
    app.state.entitlements = ReadOnly() if read_only else None
    app.state.identity = IdentityConfig("unused", "https://issuer.test", ())
    if role is not None:
        member = Member(uuid4(), uuid4(), uuid4(), role, "user_x", "org_x")
        app.dependency_overrides[current_member] = lambda: member
    return client


def request(client: TestClient, route: APIRoute) -> Any:
    path = route.path
    for param in route.dependant.path_params:
        path = path.replace(f"{{{param.name}}}", str(uuid4()))
    method = sorted(route.methods)[0]
    query = {p.name: "1" for p in route.dependant.query_params}
    return client.request(method, path, params=query, json={},
                          headers={"Idempotency-Key": "matrix"})


MEMBER_ROUTES = [r for r in routes() if ENDPOINT_POLICY[r.name].auth == "member"]


@pytest.mark.parametrize("route", MEMBER_ROUTES, ids=lambda r: r.name)
def test_member_routes_refuse_a_missing_session(route: APIRoute) -> None:
    response = request(client_for(None), route)
    assert response.status_code == 401 and response.json()["code"] == "session_required"


GUARDED = [(r, role) for r in MEMBER_ROUTES for role in MemberRole
           if ENDPOINT_POLICY[r.name].capability
           and not can(role, ENDPOINT_POLICY[r.name].capability)]  # type: ignore[arg-type]


@pytest.mark.parametrize(("route", "role"), GUARDED,
                         ids=lambda v: v.name if isinstance(v, APIRoute) else v.value)
def test_roles_without_the_capability_are_refused_before_any_read(
    route: APIRoute, role: MemberRole
) -> None:
    response = request(client_for(role), route)
    assert response.status_code == 403 and response.json()["code"] == "forbidden"


WRITABLE = [r for r in MEMBER_ROUTES if ENDPOINT_POLICY[r.name].writable]


@pytest.mark.parametrize("route", WRITABLE, ids=lambda r: r.name)
def test_read_only_businesses_are_refused_before_any_write(route: APIRoute) -> None:
    response = request(client_for(MemberRole.OWNER, read_only=True), route)
    assert response.status_code == 403 and response.json()["code"] == "read_only"


def test_signed_webhooks_refuse_unsigned_bodies() -> None:
    client = client_for(None)
    client.app.state.clerk_webhook_secret = "whsec_dGVzdHNlY3JldHRlc3RzZWNyZXQ="  # type: ignore[attr-defined]
    response = client.post("/v1/webhooks/clerk", content=b"{}")
    assert response.status_code == 400 and response.json()["code"] == "signature_invalid"


def test_signed_paddle_webhooks_refuse_unsigned_bodies() -> None:
    client = client_for(None)
    client.app.state.paddle_webhook_secret = "pdl_ntfset_matrix"  # type: ignore[attr-defined]
    response = client.post("/v1/webhooks/paddle", content=b"{}")
    assert response.status_code == 400 and response.json()["code"] == "signature_invalid"
