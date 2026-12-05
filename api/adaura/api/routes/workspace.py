"""Workspace summary, notifications and billing usage (FR-003, FR-126, FR-127 foundation,
FR-128 and FR-136 to FR-138)."""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel

from adaura.adapters.entitlements import EntitlementStore
from adaura.adapters.events import EventStore
from adaura.adapters.notifications import Notification, NotificationStore
from adaura.adapters.team import TeamStore
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import READS, WRITES
from adaura.api.errors import ApiError
from adaura.domain.billing.entitlements import Usage
from adaura.domain.identity.roles import capabilities

router = APIRouter(prefix="/v1", tags=["workspace"])
CurrentMember = Annotated[Member, Depends(current_member)]


def _state(request: Request, name: str) -> Any:
    store = getattr(request.app.state, name, None)
    if store is None:
        raise ApiError(503, "service_unavailable", "This service is not configured yet.")
    return store


class PlanOut(BaseModel):
    code: str | None
    name: str | None
    source: Literal["test_override", "subscription", "none"]
    write_mode: Literal["full", "read_only"]


class UsageOut(BaseModel):
    plan: PlanOut
    campaign_slots: int
    campaign_slots_used: int
    connected_accounts: int
    connected_accounts_used: int
    monthly_credits: int
    top_up_credits: int


class WorkspaceResponse(BaseModel):
    business_id: UUID
    business_name: str
    user_id: UUID
    role: Literal["owner", "editor", "viewer"]
    capabilities: list[str]
    usage: UsageOut
    unread_notifications: int
    last_event_id: int


class NotificationOut(BaseModel):
    id: UUID
    kind: str
    title: str
    body: str | None
    link: str | None
    job_id: UUID | None
    created_at: datetime
    read_at: datetime | None


class NotificationsResponse(BaseModel):
    notifications: list[NotificationOut]


class NotificationChange(BaseModel):
    read: Literal[True]


def _usage_out(usage: Usage) -> UsageOut:
    e = usage.entitlement
    return UsageOut(
        plan=PlanOut(code=e.plan_code, name=e.plan_name, source=e.source.value,
                     write_mode=e.write_mode.value),
        campaign_slots=e.campaign_slots,
        campaign_slots_used=usage.campaign_slots_used,
        connected_accounts=e.connected_accounts,
        connected_accounts_used=usage.connected_accounts_used,
        monthly_credits=usage.monthly_credits,
        top_up_credits=usage.top_up_credits,
    )


def _notification_out(n: Notification) -> NotificationOut:
    return NotificationOut(id=n.id, kind=n.kind, title=n.title, body=n.body, link=n.link,
                           job_id=n.job_id, created_at=n.created_at, read_at=n.read_at)


@router.get("/workspace", response_model=WorkspaceResponse, dependencies=READS)
async def get_workspace(request: Request, member: CurrentMember) -> WorkspaceResponse:
    team: TeamStore = _state(request, "team")
    entitlements: EntitlementStore = _state(request, "entitlements")
    notifications: NotificationStore = _state(request, "notifications")
    events: EventStore = _state(request, "events")
    profile = await team.profile(member)
    return WorkspaceResponse(
        business_id=member.business_id,
        business_name=profile.business_name,
        user_id=member.user_id,
        role=member.role.value,
        capabilities=sorted(c.value for c in capabilities(member.role)),
        usage=_usage_out(await entitlements.usage(member)),
        unread_notifications=await notifications.unread_count(member),
        last_event_id=await events.last_sequence(member),
    )


@router.get("/billing/usage", response_model=UsageOut, dependencies=READS)
async def get_billing_usage(request: Request, member: CurrentMember) -> UsageOut:
    entitlements: EntitlementStore = _state(request, "entitlements")
    return _usage_out(await entitlements.usage(member))


@router.get("/notifications", response_model=NotificationsResponse, dependencies=READS)
async def list_notifications(
    request: Request,
    member: CurrentMember,
    unread_only: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> NotificationsResponse:
    store: NotificationStore = _state(request, "notifications")
    rows = await store.list(member, unread_only, limit)
    return NotificationsResponse(notifications=[_notification_out(n) for n in rows])


@router.patch("/notifications/{notification_id}", response_model=NotificationOut,
              dependencies=WRITES)
async def mark_notification_read(
    request: Request, notification_id: UUID, change: NotificationChange, member: CurrentMember
) -> NotificationOut:
    """Personal state, so allowed in read-only mode."""
    store: NotificationStore = _state(request, "notifications")
    found = await store.mark_read(member, notification_id)
    if found is None:
        raise ApiError(404, "not_found", "That notification was not found.")
    return _notification_out(found)
