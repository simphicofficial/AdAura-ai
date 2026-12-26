"""Occasion emails (D56, FR-038), a scheduler tick that writes them; ``email.py`` sends them.

Every hour, for each business where it is morning: work out which occasions are due, and write
one email for each Owner and Editor who wants it. The occasions are recorded and the emails
written in one transaction, so a repeated or interrupted scan can neither send twice nor forget
one. Nothing is recorded while nobody can get the email, so it goes out once somebody can.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlencode
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.email.layout import Footer, render_html, render_text
from adaura.adapters.email_deliveries import (
    OCCASIONS,
    Written,
    add_email,
    last_email_at,
    may_plan,
    new_token,
    recipients,
)
from adaura.adapters.occasions import (
    handled_occasions,
    load_calendar,
    load_settings,
    record_alert,
)
from adaura.domain.email_content import EmailContent
from adaura.domain.planning.occasion_emails import (
    compose,
    email_window,
    is_morning,
    occasions_to_email,
)
from adaura.domain.planning.occasions import expand, local_today
from adaura.workers.occasions import each_business

ALERT_KIND = "email"


@dataclass(frozen=True)
class Site:
    """Where links lead and what the footer says; both come from settings."""

    web_url: str
    postal_address: str | None = None

    def link(self, clerk_org_id: str, page: str) -> str:
        """A page of the web app, opened in this business: a person may have several."""
        return f"{self.web_url}/open?{urlencode({'business': clerk_org_id, 'to': page})}"

    def write(self, content: EmailContent, token: str, settings_url: str) -> Written:
        footer = Footer(f"{self.web_url}/unsubscribe?token={token}", settings_url,
                        self.postal_address)
        return Written(content.subject, render_text(content, footer),
                       render_html(content, footer),
                       f"{self.web_url}/api/email/unsubscribe?token={token}")


async def email_business(conn: AsyncConnection, business_id: UUID, now: datetime, site: Site,
                         token: Callable[[], str] = new_token) -> int:
    """Write today's email for one business. Returns how many people it goes to."""
    settings = await load_settings(conn)
    if not is_morning(now, settings.timezone):
        return 0
    today = local_today(now, settings.timezone)
    last = await last_email_at(conn, business_id, OCCASIONS)
    window = email_window(today)
    calendar = await load_calendar(conn, *window)
    due = occasions_to_email(
        expand(calendar.catalog, calendar.customs, calendar.overrides, settings.region, window,
               today),
        await handled_occasions(conn, ALERT_KIND), today,
        local_today(last, settings.timezone) if last else None)
    if not due or not await may_plan(conn):
        return 0
    people = await recipients(conn, business_id, OCCASIONS)
    if not people:
        return 0
    row = await (await conn.execute("select name, clerk_org_id from adaura.businesses"
                                    " where id = %s", (business_id,))).fetchone()
    if row is None:
        return 0
    name, clerk_org_id = row
    for occasion in due:
        # Another scan recorded one at the same moment: let it write the email.
        if not await record_alert(conn, business_id, occasion.occasion_id, occasion.custom,
                                  occasion.occurrence, ALERT_KIND, occasion.date):
            raise RuntimeError("occasion email already recorded")
    content = compose(due, today, name, lambda page: site.link(clerk_org_id, page))
    for user_id in people:
        secret = token()
        await add_email(conn, business_id, user_id, OCCASIONS, secret,
                        site.write(content, secret, site.link(clerk_org_id, "/notifications")), now)
    return len(people)


async def scan_occasion_emails(pool: AsyncConnectionPool, site: Site,
                               now: datetime | None = None,
                               only: set[UUID] | None = None) -> dict[str, int]:
    moment = now or datetime.now(UTC)
    return await each_business(
        pool, "emails", lambda conn, business: email_business(conn, business, moment, site), only)
