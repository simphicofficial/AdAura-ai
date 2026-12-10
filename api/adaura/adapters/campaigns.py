"""Campaign records through RLS (FR-020, FR-024, FR-030, FR-092, FR-093, FR-095).

Every query runs in the member's tenant context, so another business's campaign is invisible
and reads as "not found". Draft creation snapshots the current complete brand version and takes
a campaign slot (``adaura.allocate_slot``) in one transaction: if any step fails, nothing is
kept. The ``campaigns_core`` migration sets the creator and editor from the context, guards
immutable columns and the lifecycle, and records status history.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import invalidate_content
from adaura.adapters.credits import allocate_slot
from adaura.adapters.fittings import supersede_stale
from adaura.adapters.tenancy import Member, tenant_transaction
from adaura.domain.billing.entitlements import SlotKind
from adaura.domain.campaigns.campaigns import (
    Campaign,
    CampaignInputs,
    CampaignRefused,
    Cursor,
    EditPlan,
    Objective,
    PresentationMode,
)
from adaura.domain.campaigns.lifecycle import CampaignStatus

MAX_PAGE = 100


@dataclass(frozen=True)
class StatusChange:
    from_status: CampaignStatus | None
    to_status: CampaignStatus
    changed_by: UUID | None
    changed_at: datetime


@dataclass(frozen=True)
class Page:
    campaigns: list[Campaign]
    next_cursor: Cursor | None


class CampaignStore(Protocol):
    async def create(self, member: Member, inputs: CampaignInputs) -> Campaign: ...

    async def get(self, member: Member, campaign_id: UUID) -> Campaign | None: ...

    async def history(self, member: Member, campaign_id: UUID) -> list[StatusChange]: ...

    async def list(self, member: Member, status: CampaignStatus | None, after: Cursor | None,
                   limit: int) -> Page: ...

    async def latest(self, member: Member) -> Campaign | None: ...

    async def update(self, member: Member, campaign_id: UUID, plan: EditPlan,
                     expected_revision: int) -> Campaign: ...


_SELECT = (
    "select c.id, c.name, c.objective::text, c.product_name, c.product_description,"
    " c.presentation_mode::text, c.status::text, c.stage, c.revision, c.brand_version_id,"
    " v.version, c.created_by, c.updated_by, c.created_at, c.updated_at"
    " from adaura.campaigns c"
    " join adaura.brand_versions v"
    "   on v.business_id = c.business_id and v.id = c.brand_version_id"
)


def _campaign(row: tuple[Any, ...]) -> Campaign:
    return Campaign(
        id=row[0],
        inputs=CampaignInputs(
            name=row[1],
            objective=Objective(row[2]),
            product_name=row[3],
            product_description=row[4],
            presentation_mode=PresentationMode(row[5]),
        ),
        status=CampaignStatus(row[6]),
        stage=row[7],
        revision=int(row[8]),
        brand_version_id=row[9],
        brand_version=int(row[10]),
        created_by=row[11],
        updated_by=row[12],
        created_at=row[13],
        updated_at=row[14],
    )


async def _fetch(conn: AsyncConnection, campaign_id: UUID) -> Campaign | None:
    cursor = await conn.execute(f"{_SELECT} where c.id = %s", (campaign_id,))  # noqa: S608 -- constant query text, values bound
    row = await cursor.fetchone()
    return _campaign(row) if row else None


async def _audit(conn: AsyncConnection, member: Member, action: str, campaign_id: UUID,
                 details: dict[str, Any]) -> None:
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, 'campaign', %s, %s)",
        (member.business_id, member.user_id, member.role.value, action, str(campaign_id),
         Jsonb(details)),
    )



def _list_query(by_status: bool, after: bool) -> str:
    """One fixed query text per filter combination; every value is bound."""
    conditions = ["c.business_id = %s"]
    if by_status:
        conditions.append("c.status = %s::adaura.campaign_status")
    if after:
        conditions.append("(c.updated_at, c.id) < (%s, %s)")
    return (f"{_SELECT} where {' and '.join(conditions)}"  # noqa: S608 -- constant conditions
            " order by c.updated_at desc, c.id desc limit %s")


_LIST_QUERIES = {(s, a): _list_query(s, a) for s in (False, True) for a in (False, True)}

class PostgresCampaignStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def create(self, member: Member, inputs: CampaignInputs) -> Campaign:
        async with tenant_transaction(self._pool, member) as conn:
            # The current version of a complete brand is the campaign's snapshot (FR-020).
            cursor = await conn.execute(
                "select v.id from adaura.brand_profiles p"
                " join adaura.brand_versions v"
                "   on v.business_id = p.business_id and v.version = p.current_version"
                " where p.business_id = %s and p.setup_state = 'complete'",
                (member.business_id,),
            )
            brand = await cursor.fetchone()
            if brand is None:
                raise CampaignRefused("brand_incomplete")
            # Serializes on the business's usage row: the last free slot goes to one request.
            await allocate_slot(conn, SlotKind.CAMPAIGN)
            cursor = await conn.execute(
                "insert into adaura.campaigns (business_id, brand_version_id, name, objective,"
                " product_name, product_description, presentation_mode)"
                " values (%s, %s, %s, %s::adaura.campaign_objective, %s, %s,"
                " %s::adaura.presentation_mode) returning id",
                (member.business_id, brand[0], inputs.name, inputs.objective.value,
                 inputs.product_name, inputs.product_description,
                 inputs.presentation_mode.value),
            )
            created = await cursor.fetchone()
            assert created is not None
            campaign = await _fetch(conn, created[0])
            assert campaign is not None
            await _audit(conn, member, "campaign.created", campaign.id,
                         {"brand_version": campaign.brand_version,
                          "objective": inputs.objective.value})
        return campaign

    async def get(self, member: Member, campaign_id: UUID) -> Campaign | None:
        async with tenant_transaction(self._pool, member) as conn:
            return await _fetch(conn, campaign_id)

    async def history(self, member: Member, campaign_id: UUID) -> list[StatusChange]:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "select from_status::text, to_status::text, changed_by, changed_at"
                " from adaura.campaign_status_history"
                " where business_id = %s and campaign_id = %s order by id",
                (member.business_id, campaign_id),
            )
            rows = await cursor.fetchall()
        return [
            StatusChange(CampaignStatus(r[0]) if r[0] else None, CampaignStatus(r[1]), r[2], r[3])
            for r in rows
        ]

    async def list(self, member: Member, status: CampaignStatus | None, after: Cursor | None,
                   limit: int) -> Page:
        limit = max(1, min(limit, MAX_PAGE))
        params: list[Any] = [member.business_id]
        if status is not None:
            params.append(status.value)
        if after is not None:
            params.extend([after.updated_at, after.id])
        query = _LIST_QUERIES[(status is not None, after is not None)]
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(query, (*params, limit + 1))
            rows = await cursor.fetchall()
        campaigns = [_campaign(r) for r in rows[:limit]]
        more = len(rows) > limit
        last = campaigns[-1] if campaigns else None
        return Page(campaigns, Cursor(last.updated_at, last.id) if more and last else None)

    async def latest(self, member: Member) -> Campaign | None:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                f"{_SELECT} where c.business_id = %s order by c.created_at desc, c.id desc"  # noqa: S608 -- constant query text, values bound
                " limit 1",
                (member.business_id,),
            )
            row = await cursor.fetchone()
        return _campaign(row) if row else None

    async def update(self, member: Member, campaign_id: UUID, plan: EditPlan,
                     expected_revision: int) -> Campaign:
        inputs = plan.inputs
        async with tenant_transaction(self._pool, member) as conn:
            # Compare-and-set on the revision: a concurrent edit makes zero rows match.
            cursor = await conn.execute(
                "update adaura.campaigns set name = %s,"
                " objective = %s::adaura.campaign_objective, product_name = %s,"
                " product_description = %s, presentation_mode = %s::adaura.presentation_mode,"
                " status = %s::adaura.campaign_status, stage = %s"
                " where id = %s and revision = %s returning id",
                (inputs.name, inputs.objective.value, inputs.product_name,
                 inputs.product_description, inputs.presentation_mode.value, plan.status.value,
                 plan.stage, campaign_id, expected_revision),
            )
            if await cursor.fetchone() is None:
                raise CampaignRefused("stale_revision")
            if plan.withdraw_approvals:
                # The plan no longer matches the campaign: its approval stops standing (FR-095).
                await conn.execute(
                    "update adaura.approvals set superseded_at = now()"
                    " where business_id = %s and campaign_id = %s and superseded_at is null",
                    (member.business_id, campaign_id),
                )
            superseded: tuple[UUID, ...] = ()
            if "presentation_mode" in plan.changed:
                # A fitting belongs to the on-model path: leaving it ends the fittings, and
                # coming back needs a new one.
                superseded = await supersede_stale(conn, member.business_id, campaign_id)
            stale: tuple[UUID, ...] = ()
            if plan.withdraw_approvals or "presentation_mode" in plan.changed:
                # Content generated from the old plan or mode no longer matches (D34).
                stale = await invalidate_content(conn, member.business_id, campaign_id)
            campaign = await _fetch(conn, campaign_id)
            assert campaign is not None
            await _audit(conn, member, "campaign.updated", campaign_id,
                         {"fields": list(plan.changed), "status": plan.status.value,
                          "stage": plan.stage, "revision": campaign.revision,
                          "approvals_withdrawn": plan.withdraw_approvals,
                          "fittings_superseded": [str(f) for f in superseded],
                          "sets_stale": [str(s) for s in stale]})
        return campaign
