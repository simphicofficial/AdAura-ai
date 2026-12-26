"""Fourteen-day occasion alerts (FR-038), a scheduler tick.

Every hour the scheduler walks live businesses (IDs only, through a worker definer function)
and, inside each business's own transaction, works out which occurrences start within 14 days
of that business's local date. Each new alert notifies the active Owners and Editors. The
database keeps one alert per occurrence, so running the scan again sends nothing new. The tick
runs hourly because a business's day starts at a different UTC hour in each timezone.
"""

import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.occasions import load_calendar, load_settings, notify_planners, record_alert
from adaura.adapters.tenancy import business_transaction
from adaura.domain.planning.alerts import KIND, alert_window, due, notice
from adaura.domain.planning.occasions import expand, local_today

log = logging.getLogger("adaura.occasions")
PAGE = 200
NOTICE_KIND = "occasion_upcoming"


async def alert_business(conn: AsyncConnection, business_id: UUID, now: datetime) -> int:
    """New alerts for one business. Runs in that business's worker transaction."""
    settings = await load_settings(conn)
    today = local_today(now, settings.timezone)
    window = alert_window(today)
    calendar = await load_calendar(conn, *window)
    created = 0
    for occurrence in due(expand(calendar.catalog, calendar.customs, calendar.overrides,
                                 settings.region, window, today)):
        if not await record_alert(conn, business_id, occurrence.occasion_id, occurrence.custom,
                                  occurrence.occurrence, KIND, occurrence.date):
            continue
        text = notice(occurrence)
        await notify_planners(conn, business_id, NOTICE_KIND, text.title, text.body, text.link)
        created += 1
    return created


async def each_business(pool: AsyncConnectionPool, what: str,
                        work: Callable[[AsyncConnection, UUID], Awaitable[int]],
                        only: set[UUID] | None = None) -> dict[str, int]:
    """Run ``work`` in every live business's own transaction; one failure does not stop the
    others. ``work`` returns how many of ``what`` it made. ``only`` limits it (tests use it)."""
    counts = {"businesses": 0, what: 0, "errors": 0}
    after: UUID | None = None
    while True:
        async with pool.connection() as conn, conn.transaction():
            cursor = await conn.execute(
                "select business_id from adaura.businesses_for_occasion_alerts(%s, %s)",
                (after, PAGE),
            )
            page: list[UUID] = [r[0] for r in await cursor.fetchall()]
        for business_id in page:
            if only is not None and business_id not in only:
                continue
            counts["businesses"] += 1
            try:
                async with business_transaction(pool, business_id) as conn:
                    counts[what] += await work(conn, business_id)
            except Exception as error:  # noqa: BLE001 -- one business must not stop the scan
                log.warning("occasion %s for %s failed: %s", what, business_id,
                            type(error).__name__)
                counts["errors"] += 1
        if len(page) < PAGE:
            break
        after = page[-1]
    if counts[what]:
        log.info("occasion %s: %s", what, counts)
    return counts


async def scan_occasion_alerts(pool: AsyncConnectionPool, now: datetime | None = None,
                               only: set[UUID] | None = None) -> dict[str, int]:
    """Alert every live business."""
    moment = now or datetime.now(UTC)
    return await each_business(
        pool, "alerts", lambda conn, business: alert_business(conn, business, moment), only)
