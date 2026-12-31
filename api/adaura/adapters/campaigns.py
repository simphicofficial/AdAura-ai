"""Campaign records through RLS (FR-020, FR-024, FR-030, FR-092, FR-093, FR-095).

Every query runs in the member's tenant context, so another business's campaign is invisible
and reads as "not found". Draft creation snapshots the current complete brand version and takes
a campaign slot (``adaura.allocate_slot``) in one transaction: if any step fails, nothing is
kept. The ``campaigns_core`` migration sets the creator and editor from the context, guards
immutable columns and the lifecycle, and records status history.

A deleted campaign keeps its row and is invisible here through the same policy. The database
decides whether it may go and whether it still counts against the plan (``campaign_deletion``
migration, D66).
"""

from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import invalidate_content
from adaura.adapters.credits import allocate_slot
from adaura.adapters.fittings import supersede_stale
from adaura.adapters.postgres import together
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.billing.entitlements import SlotKind
from adaura.domain.campaigns.campaigns import (
    EDITABLE_FIELDS,
    Campaign,
    CampaignInputs,
    CampaignRefused,
    Cursor,
    EditPlan,
    Objective,
    Planned,
    PresentationMode,
    RefusalCode,
    total_spend,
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


@dataclass(frozen=True)
class Deletion:
    """What deleting a campaign would do now."""

    blocked_by: str | None
    # Until when it would still count against the plan's campaign limit; ``None`` when its
    # place is free at once.
    counts_until: datetime | None
    revision: int


class CampaignStore(Protocol):
    async def create(self, member: Member, inputs: CampaignInputs) -> Campaign: ...

    async def get(self, member: Member, campaign_id: UUID) -> Campaign | None: ...

    async def history(self, member: Member, campaign_id: UUID) -> list[StatusChange]: ...

    async def detail(self, member: Member,
                     campaign_id: UUID) -> tuple[Campaign, list[StatusChange]] | None: ...

    async def list(self, member: Member, status: CampaignStatus | None, after: Cursor | None,
                   limit: int) -> Page: ...

    async def latest(self, member: Member) -> Campaign | None: ...

    async def update(self, member: Member, campaign_id: UUID, plan: EditPlan,
                     expected_revision: int) -> Campaign: ...

    async def deletion(self, member: Member, campaign_id: UUID) -> Deletion | None: ...

    async def delete(self, member: Member, campaign_id: UUID,
                     expected_revision: int) -> datetime | None: ...


_DELETE_REFUSALS: dict[str, RefusalCode] = {
    "P0002": "not_found", "AD008": "campaign_live", "AD009": "work_in_progress",
    "AD010": "stale_revision",
}

# A member's own fields are named once, in the domain, and are columns of the same names.
_ENUMS = {"objective": "adaura.campaign_objective",
          "presentation_mode": "adaura.presentation_mode"}
_PLACES = {name: f"%s::{_ENUMS[name]}" if name in _ENUMS else "%s" for name in EDITABLE_FIELDS}
_COLUMNS = ", ".join(EDITABLE_FIELDS)
_VALUES = ", ".join(_PLACES.values())
_CHANGES = ", ".join(f"{name} = {place}" for name, place in _PLACES.items())
_READ = ", ".join(f"c.{name}::text" if name in _ENUMS else f"c.{name}"
                  for name in EDITABLE_FIELDS)

# With each campaign: the newest plan once it is past drafting, and the picture to show, so a
# list needs no further reads (FR-092, D65). Both come through an index on the campaign.
_SELECT = (
    "select c.id, c.status::text, c.stage, c.revision, c.brand_version_id, v.version,"  # noqa: S608 -- constant column names
    " c.created_by, c.updated_by, c.created_at, c.updated_at, c.wishes_saved_at,"
    " p.starts_on, p.ends_on, p.budget_kind, p.budget_minor, p.currency,"
    f" coalesce(sv.asset_id, photo.asset_id), {_READ}"
    " from adaura.campaigns c"
    " join adaura.brand_versions v"
    "   on v.business_id = c.business_id and v.id = c.brand_version_id"
    " left join lateral ("
    "   select n.starts_on, n.ends_on, n.budget_kind, n.budget_minor, n.currency"
    "   from adaura.plan_versions n"
    "   where n.business_id = c.business_id and n.campaign_id = c.id"
    "     and c.stage not in ('brief', 'planning')"
    "   order by n.version desc limit 1) p on true"
    " left join adaura.content_selections s"
    "   on s.business_id = c.business_id and s.campaign_id = c.id"
    " left join adaura.creative_versions sv"
    "   on sv.business_id = s.business_id and sv.id = s.visual_version_id"
    " left join adaura.campaign_creative_input_images photo"
    "   on photo.business_id = c.business_id and photo.campaign_id = c.id and photo.is_primary"
)
_FIRST_INPUT = 17


def _plan(starts_on: Any, ends_on: Any, kind: Any, amount: Any, currency: Any) -> Planned | None:
    if starts_on is None:
        return None
    total = total_spend(kind, int(amount), (ends_on - starts_on).days + 1)
    return Planned(starts_on, ends_on, total, currency, "plan")


def _campaign(row: tuple[Any, ...]) -> Campaign:
    typed = dict(zip(EDITABLE_FIELDS, row[_FIRST_INPUT:], strict=True))
    typed["objective"] = Objective(typed["objective"])
    typed["presentation_mode"] = PresentationMode(typed["presentation_mode"])
    return Campaign(
        id=row[0],
        inputs=CampaignInputs(**typed),
        status=CampaignStatus(row[1]),
        stage=row[2],
        revision=int(row[3]),
        brand_version_id=row[4],
        brand_version=int(row[5]),
        created_by=row[6],
        updated_by=row[7],
        created_at=row[8],
        updated_at=row[9],
        wishes_saved_at=row[10],
        plan=_plan(*row[11:16]),
        picture_asset_id=row[16],
    )


def _stored(inputs: CampaignInputs) -> tuple[Any, ...]:
    """The values of a member's fields, in the order of ``EDITABLE_FIELDS``."""
    return tuple(value.value if isinstance(value, StrEnum) else value
                 for value in (getattr(inputs, name) for name in EDITABLE_FIELDS))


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

async def _history(conn: AsyncConnection, business_id: UUID,
                   campaign_id: UUID) -> list[StatusChange]:
    cursor = await conn.execute(
        "select from_status::text, to_status::text, changed_by, changed_at"
        " from adaura.campaign_status_history"
        " where business_id = %s and campaign_id = %s order by id",
        (business_id, campaign_id),
    )
    return [
        StatusChange(CampaignStatus(r[0]) if r[0] else None, CampaignStatus(r[1]), r[2], r[3])
        for r in await cursor.fetchall()
    ]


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
                f"insert into adaura.campaigns (business_id, brand_version_id, {_COLUMNS})"  # noqa: S608 -- constant column names, values bound
                f" values (%s, %s, {_VALUES}) returning id",
                (member.business_id, brand[0], *_stored(inputs)),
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
        async with tenant_read(self._pool, member) as conn:
            return await _fetch(conn, campaign_id)

    async def history(self, member: Member, campaign_id: UUID) -> list[StatusChange]:
        async with tenant_read(self._pool, member) as conn:
            return await _history(conn, member.business_id, campaign_id)

    async def detail(self, member: Member,
                     campaign_id: UUID) -> tuple[Campaign, list[StatusChange]] | None:
        async with tenant_read(self._pool, member) as conn:
            campaign, history = await together(
                conn, _fetch(conn, campaign_id),
                _history(conn, member.business_id, campaign_id))
        return (campaign, history) if campaign is not None else None

    async def list(self, member: Member, status: CampaignStatus | None, after: Cursor | None,
                   limit: int) -> Page:
        limit = max(1, min(limit, MAX_PAGE))
        params: list[Any] = [member.business_id]
        if status is not None:
            params.append(status.value)
        if after is not None:
            params.extend([after.updated_at, after.id])
        query = _LIST_QUERIES[(status is not None, after is not None)]
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(query, (*params, limit + 1))
            rows = await cursor.fetchall()
        campaigns = [_campaign(r) for r in rows[:limit]]
        more = len(rows) > limit
        last = campaigns[-1] if campaigns else None
        return Page(campaigns, Cursor(last.updated_at, last.id) if more and last else None)

    async def latest(self, member: Member) -> Campaign | None:
        async with tenant_read(self._pool, member) as conn:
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
                f"update adaura.campaigns set {_CHANGES},"  # noqa: S608 -- constant column names, values bound
                " status = %s::adaura.campaign_status, stage = %s"
                " where id = %s and revision = %s returning id",
                (*_stored(inputs), plan.status.value, plan.stage, campaign_id,
                 expected_revision),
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

    async def deletion(self, member: Member, campaign_id: UUID) -> Deletion | None:
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(
                "select blocked_by, counts_until, revision from adaura.campaign_deletion(%s)",
                (campaign_id,))
            row = await cursor.fetchone()
        return Deletion(row[0], row[1], int(row[2])) if row else None

    async def delete(self, member: Member, campaign_id: UUID,
                     expected_revision: int) -> datetime | None:
        """Hide the campaign for good. Returns until when it still counts against the plan."""
        try:
            async with tenant_transaction(self._pool, member) as conn:
                cursor = await conn.execute("select adaura.delete_campaign(%s, %s)",
                                            (campaign_id, expected_revision))
                row = await cursor.fetchone()
                counts_until: datetime | None = row[0] if row else None
                await _audit(conn, member, "campaign.deleted", campaign_id, {
                    "counts_until": counts_until.isoformat() if counts_until else None})
        except pg_errors.Error as error:
            code = _DELETE_REFUSALS.get(error.sqlstate or "")
            if code is None:
                raise
            raise CampaignRefused(code) from error
        return counts_until
