"""Occasion calendar storage (FR-033–038) and business settings (D28).

The loaders take a connection so the API (``tenant_transaction``) and the worker's alert scan
(``business_transaction``) read through the same row-level security.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.brand import load_brand
from adaura.adapters.postgres import together
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.planning.occasions import (
    DEFAULT_SETTINGS,
    CatalogOccasion,
    CustomInput,
    CustomOccasion,
    Kind,
    OccasionRefused,
    Override,
    Region,
    Settings,
    parse_rule,
)

MAX_CUSTOM_OCCASIONS = 200
Window = tuple[date, date]


async def load_settings(conn: AsyncConnection) -> Settings:
    cursor = await conn.execute(
        "select region::text, timezone, revision from adaura.business_settings"
    )
    row = await cursor.fetchone()
    return Settings(Region(row[0]), row[1], int(row[2])) if row else DEFAULT_SETTINGS


def _catalog(row: tuple[Any, ...]) -> CatalogOccasion:
    kind = Kind(row[3])
    return CatalogOccasion(row[0], row[1], row[2], kind, frozenset(Region(r) for r in row[4]),
                           parse_rule(kind, row[5]), tuple(row[6]), int(row[7]), row[8])


_CATALOG = ("select id, key, name, kind::text, regions::text[], rule, hashtags, lead_days, tone"
            " from adaura.occasions")


async def load_catalog(conn: AsyncConnection) -> list[CatalogOccasion]:
    cursor = await conn.execute(f"{_CATALOG} order by key")  # noqa: S608 -- constant query
    return [_catalog(r) for r in await cursor.fetchall()]


def _custom(row: tuple[Any, ...]) -> CustomOccasion:
    return CustomOccasion(row[0], row[1], row[2], row[3], Region(row[4]) if row[4] else None,
                          tuple(row[5]), int(row[6]), row[7])


_CUSTOM = ("select id, name, starts_on, ends_on, region::text, hashtags, lead_days, note"
           " from adaura.business_occasions")


async def load_customs(conn: AsyncConnection, start: date, end: date) -> list[CustomOccasion]:
    cursor = await conn.execute(
        f"{_CUSTOM} where starts_on <= %s and coalesce(ends_on, starts_on) >= %s"  # noqa: S608 -- constant query, values bound
        " order by starts_on, id",
        (end, start),
    )
    return [_custom(r) for r in await cursor.fetchall()]


async def load_overrides(conn: AsyncConnection) -> list[Override]:
    cursor = await conn.execute(
        "select occasion_id, occurrence, override_date, estimated_date"
        " from adaura.occasion_overrides"
    )
    return [Override(*r) for r in await cursor.fetchall()]


@dataclass(frozen=True)
class Calendar:
    settings: Settings
    catalog: list[CatalogOccasion]
    customs: list[CustomOccasion]
    overrides: list[Override]


async def load_calendar(conn: AsyncConnection, start: date, end: date) -> Calendar:
    return Calendar(*await together(conn, load_settings(conn), load_catalog(conn),
                                    load_customs(conn, start, end), load_overrides(conn)))


@dataclass(frozen=True)
class CalendarPage:
    """What the occasions screen shows: the calendar of one window, and the name hashtags use."""

    calendar: Calendar
    window: Window
    brand_name: str | None


async def _audit(conn: AsyncConnection, member: Member, action: str, target_type: str,
                 target_id: str, details: dict[str, Any]) -> None:
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, %s, %s, %s)",
        (member.business_id, member.user_id, member.role.value, action, target_type,
         target_id, Jsonb(details)),
    )


class OccasionStore(Protocol):
    async def settings(self, member: Member) -> Settings: ...

    async def save_settings(self, member: Member, region: Region, timezone: str,
                            expected_revision: int) -> Settings: ...

    async def page(self, member: Member,
                   window: Callable[[Settings], Window]) -> CalendarPage: ...

    async def catalog_occasion(self, member: Member,
                               occasion_id: UUID) -> CatalogOccasion | None: ...

    async def create_custom(self, member: Member, custom: CustomInput) -> CustomOccasion: ...

    async def delete_custom(self, member: Member, occasion_id: UUID) -> bool: ...

    async def set_override(self, member: Member, override: Override) -> Override: ...

    async def clear_override(self, member: Member, occasion_id: UUID,
                             occurrence: str) -> bool: ...


class PostgresOccasionStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def settings(self, member: Member) -> Settings:
        async with tenant_read(self._pool, member) as conn:
            return await load_settings(conn)

    async def save_settings(self, member: Member, region: Region, timezone: str,
                            expected_revision: int) -> Settings:
        """Compare-and-set: revision 0 means the business still uses the defaults."""
        try:
            async with tenant_transaction(self._pool, member) as conn:
                if expected_revision == 0:
                    cursor = await conn.execute(
                        "insert into adaura.business_settings (business_id, region, timezone)"
                        " values (%s, %s::adaura.market_region, %s)"
                        " on conflict (business_id) do nothing"
                        " returning region::text, timezone, revision",
                        (member.business_id, region.value, timezone),
                    )
                else:
                    cursor = await conn.execute(
                        "update adaura.business_settings"
                        " set region = %s::adaura.market_region, timezone = %s"
                        " where business_id = %s and revision = %s"
                        " returning region::text, timezone, revision",
                        (region.value, timezone, member.business_id, expected_revision),
                    )
                row = await cursor.fetchone()
                if row is None:
                    raise OccasionRefused("stale_revision")
                saved = Settings(Region(row[0]), row[1], int(row[2]))
                await _audit(conn, member, "business.settings_updated", "business",
                             str(member.business_id),
                             {"region": region.value, "timezone": timezone,
                              "revision": saved.revision})
                return saved
        except pg_errors.InvalidParameterValue as error:
            raise OccasionRefused("invalid_timezone", ("timezone",)) from error

    async def page(self, member: Member, window: Callable[[Settings], Window]) -> CalendarPage:
        """``window`` chooses the first and last day from the business's own settings."""
        async with tenant_read(self._pool, member) as conn:
            chosen = window(await load_settings(conn))
            calendar, brand = await together(conn, load_calendar(conn, *chosen),
                                             load_brand(conn, member.business_id))
        return CalendarPage(calendar, chosen, brand.fields.brand_name)

    async def catalog_occasion(self, member: Member,
                               occasion_id: UUID) -> CatalogOccasion | None:
        async with tenant_read(self._pool, member) as conn:
            cursor = await conn.execute(f"{_CATALOG} where id = %s",  # noqa: S608 -- constant query, values bound
                                        (occasion_id,))
            row = await cursor.fetchone()
        return _catalog(row) if row else None

    async def create_custom(self, member: Member, custom: CustomInput) -> CustomOccasion:
        async with tenant_transaction(self._pool, member) as conn:
            # Serialize creates per business so the cap holds under concurrency.
            await conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))",
                               (f"business_occasions:{member.business_id}",))
            cursor = await conn.execute("select count(*) from adaura.business_occasions")
            count = await cursor.fetchone()
            if count is not None and count[0] >= MAX_CUSTOM_OCCASIONS:
                raise OccasionRefused("too_many_occasions")
            cursor = await conn.execute(
                "insert into adaura.business_occasions"
                " (business_id, name, starts_on, ends_on, region, hashtags, lead_days, note)"
                " values (%s, %s, %s, %s, %s::adaura.market_region, %s, %s, %s)"
                " returning id, name, starts_on, ends_on, region::text, hashtags, lead_days,"
                " note",
                (member.business_id, custom.name, custom.starts_on, custom.ends_on,
                 custom.region.value if custom.region else None, list(custom.hashtags),
                 custom.lead_days, custom.note),
            )
            row = await cursor.fetchone()
            assert row is not None  # noqa: S101 -- insert ... returning always yields a row
            created = _custom(row)
            await _audit(conn, member, "occasion.created", "business_occasion",
                         str(created.id), {"name": created.name,
                                           "starts_on": created.starts_on.isoformat()})
            return created

    async def delete_custom(self, member: Member, occasion_id: UUID) -> bool:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "delete from adaura.business_occasions where id = %s returning name",
                (occasion_id,),
            )
            row = await cursor.fetchone()
            if row is None:
                return False
            await _audit(conn, member, "occasion.deleted", "business_occasion",
                         str(occasion_id), {"name": row[0]})
            return True

    async def set_override(self, member: Member, override: Override) -> Override:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "insert into adaura.occasion_overrides"
                " (business_id, occasion_id, occurrence, override_date, estimated_date)"
                " values (%s, %s, %s, %s, %s)"
                " on conflict (business_id, occasion_id, occurrence) do update"
                " set override_date = excluded.override_date,"
                "     estimated_date = excluded.estimated_date"
                " returning occasion_id, occurrence, override_date, estimated_date",
                (member.business_id, override.occasion_id, override.occurrence,
                 override.override_date, override.estimated_date),
            )
            row = await cursor.fetchone()
            assert row is not None  # noqa: S101 -- upsert ... returning always yields a row
            await _audit(conn, member, "occasion.override_set", "occasion",
                         str(override.occasion_id),
                         {"occurrence": override.occurrence,
                          "override_date": override.override_date.isoformat(),
                          "estimated_date": override.estimated_date.isoformat()})
            return Override(*row)

    async def clear_override(self, member: Member, occasion_id: UUID, occurrence: str) -> bool:
        async with tenant_transaction(self._pool, member) as conn:
            cursor = await conn.execute(
                "delete from adaura.occasion_overrides where occasion_id = %s"
                " and occurrence = %s returning id",
                (occasion_id, occurrence),
            )
            if await cursor.fetchone() is None:
                return False
            await _audit(conn, member, "occasion.override_cleared", "occasion",
                         str(occasion_id), {"occurrence": occurrence})
            return True


# Alerts (FR-038): written by the worker inside one business's transaction. -----------------

async def record_alert(conn: AsyncConnection, business_id: UUID, occasion_id: UUID,
                       custom: bool, occurrence: str, kind: str, occasion_date: date) -> bool:
    """Insert the alert once. False when this occurrence was already alerted."""
    cursor = await conn.execute(
        "insert into adaura.occasion_alerts"
        " (business_id, occasion_id, business_occasion_id, occurrence, kind, occasion_date)"
        " values (%s, %s, %s, %s, %s, %s)"
        " on conflict do nothing returning id",
        (business_id, None if custom else occasion_id, occasion_id if custom else None,
         occurrence, kind, occasion_date),
    )
    return await cursor.fetchone() is not None


async def handled_occasions(conn: AsyncConnection, kind: str) -> set[tuple[str, str]]:
    """Occasions this business was already told about in this way, and those the latest plan
    of one of its campaigns is made for. A deleted campaign leaves its occasion open. Pairs of
    occasion ID and occurrence."""
    cursor = await conn.execute(
        "select coalesce(occasion_id, business_occasion_id)::text, occurrence"
        " from adaura.occasion_alerts where kind = %s"
        " union select o ->> 'occasion_id', o ->> 'occurrence' from ("
        "  select distinct on (p.campaign_id) p.brief -> 'occasion' as o"
        "  from adaura.plan_versions p join adaura.campaigns c"
        "    on c.business_id = p.business_id and c.id = p.campaign_id and c.deleted_at is null"
        "  order by p.campaign_id, p.version desc) latest"
        " where jsonb_typeof(o) = 'object'", (kind,))
    return {(row[0], row[1]) for row in await cursor.fetchall()}


async def notify_planners(conn: AsyncConnection, business_id: UUID, kind: str, title: str,
                          body: str, link: str) -> int:
    """One notice for each active Owner and Editor of the business."""
    cursor = await conn.execute(
        "insert into adaura.notifications"
        " (business_id, recipient_user_id, kind, title, body, link)"
        " select m.business_id, m.user_id, %s, %s, %s, %s from adaura.memberships m"
        " where m.business_id = %s and m.state = 'active' and m.role in ('owner', 'editor')"
        " returning id",
        (kind, title, body, link, business_id),
    )
    return len(await cursor.fetchall())
