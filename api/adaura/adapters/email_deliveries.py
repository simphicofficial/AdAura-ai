"""One row per email AdAura sends (D56): written, handed to a worker, sent, reported on.

Workers call these inside one business's transaction. Reports and unsubscribe links arrive
without a member, so they go through the narrow functions of ``20261226143941_email_delivery``.
A row's token is known only to the email that carries it; the database keeps its hash.
"""

import secrets
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from hashlib import sha256
from typing import Any, Literal, Protocol
from uuid import UUID, uuid4

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.entitlements import current_entitlement
from adaura.adapters.postgres import fetch_one, together
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.email_addresses import address_hash, can_receive

SEND_TASK = "email.send"
LEASE = timedelta(minutes=2)
Kind = Literal["occasions"]
OCCASIONS: Kind = "occasions"


def token_hash(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


@dataclass(frozen=True)
class Written:
    """An email as it will be sent, every time it is tried."""

    subject: str = field(repr=False)
    text: str = field(repr=False)
    html: str = field(repr=False)
    unsubscribe_url: str = field(repr=False)


@dataclass(frozen=True)
class Claimed:
    id: UUID
    kind: str
    attempt: int
    expires_at: datetime
    content: Written = field(repr=False)
    address: str | None = field(repr=False)  # None: this person may not get it any more


# Written by a worker, in one business's transaction ------------------------------------------

_RECIPIENTS = (
    "select m.user_id, u.email from adaura.memberships m join adaura.users u on u.id = m.user_id"
    " left join adaura.email_preferences p on p.business_id = m.business_id"
    "  and p.user_id = m.user_id and p.kind = %(kind)s"
    " where m.business_id = %(business)s and m.state = 'active' and m.role in ('owner', 'editor')"
    " and u.deleted_at is null and coalesce(p.enabled, true)"
    " and (%(only)s::uuid is null or m.user_id = %(only)s)"
)


async def recipients(conn: AsyncConnection, business_id: UUID, kind: Kind | str,
                     only: UUID | None = None) -> dict[UUID, str]:
    """Active Owners and Editors who want this kind of email and can be written to. An
    occasion email asks them to start a campaign, which a Viewer cannot do."""
    rows = await (await conn.execute(
        _RECIPIENTS, {"business": business_id, "kind": kind, "only": only})).fetchall()
    found = {row[0]: str(row[1]) for row in rows if can_receive(row[1])}
    if not found:
        return {}
    blocked = await (await conn.execute(
        "select h from unnest(%s::text[]) h where adaura.email_blocked(h)",
        ([address_hash(address) for address in found.values()],))).fetchall()
    refused = {row[0] for row in blocked}
    return {user: address for user, address in found.items()
            if address_hash(address) not in refused}


async def may_plan(conn: AsyncConnection) -> bool:
    """False while a failed payment keeps the business read-only."""
    return (await current_entitlement(conn)).writable


async def last_email_at(conn: AsyncConnection, business_id: UUID, kind: Kind) -> datetime | None:
    row = await (await conn.execute(
        "select max(created_at) from adaura.email_deliveries"
        " where business_id = %s and kind = %s", (business_id, kind))).fetchone()
    return row[0] if row else None


async def add_email(conn: AsyncConnection, business_id: UUID, user_id: UUID, kind: Kind,
                    token: str, content: Written, now: datetime) -> UUID:
    delivery_id = uuid4()
    await conn.execute(
        "insert into adaura.email_deliveries (id, business_id, recipient_user_id, kind, content,"
        " unsubscribe_hash, next_attempt_at, expires_at, created_at)"
        " values (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (delivery_id, business_id, user_id, kind, Jsonb(vars(content)), token_hash(token), now,
         now + timedelta(hours=23), now))
    return delivery_id


async def claim(conn: AsyncConnection, business_id: UUID, delivery_id: UUID) -> Claimed | None:
    """Take one email for this attempt; None when another attempt has it or it has ended."""
    row = await (await conn.execute(
        "update adaura.email_deliveries set status = 'sending', attempts = attempts + 1,"
        " lease_expires_at = now() + %s where id = %s and ((status = 'queued'"
        " and next_attempt_at <= now()) or (status = 'sending' and lease_expires_at < now()))"
        " returning recipient_user_id, kind, attempts, expires_at, content",
        (LEASE, delivery_id))).fetchone()
    if row is None:
        return None
    who = await recipients(conn, business_id, row[1], only=row[0])
    allowed = await may_plan(conn)
    return Claimed(delivery_id, row[1], int(row[2]), row[3], Written(**row[4]),
                   who.get(row[0]) if allowed else None)


async def end(conn: AsyncConnection, email: Claimed, status: Literal["sent", "skipped", "failed"],
              *, provider: str | None = None, message_id: str | None = None,
              code: str | None = None) -> bool:
    """End this attempt's row. False when a report from the service already did."""
    cursor = await conn.execute(
        "update adaura.email_deliveries set status = %s, provider = %s, message_id = %s,"
        " last_code = coalesce(%s, last_code), content = null, lease_expires_at = null,"
        " finished_at = now() where id = %s and status = 'sending' and attempts = %s",
        (status, provider, message_id, code, email.id, email.attempt))
    return cursor.rowcount == 1


async def try_later(conn: AsyncConnection, email: Claimed, wait: timedelta, code: str) -> None:
    await conn.execute(
        "update adaura.email_deliveries set status = 'queued', lease_expires_at = null,"
        " next_attempt_at = now() + %s, last_code = %s"
        " where id = %s and status = 'sending' and attempts = %s",
        (wait, code, email.id, email.attempt))


# Handing emails to the batch pool ------------------------------------------------------------

async def queue_due(pool: AsyncConnectionPool, now: datetime, limit: int = 200) -> int:
    """Queue every email whose time has come. The key holds the attempt and a ten-minute slot:
    a waiting email is queued once, and again only if its message was lost."""
    slot = int(now.timestamp()) // 600
    async with pool.connection() as conn, conn.transaction():
        due = await (await conn.execute(
            "select business_id, delivery_id, attempts from adaura.due_emails(%s)",
            (limit,))).fetchall()
        if due:
            # No conflict target: naming the column needs SELECT on the outbox (see D52).
            await conn.cursor().executemany(
                "insert into adaura.outbox (operation_key, pool, task_name, payload)"
                " values (%s, 'batch', %s, %s) on conflict do nothing",
                [(f"email:{row[1]}:{row[2]}:{slot}", SEND_TASK,
                  Jsonb({"business_id": str(row[0]), "delivery_id": str(row[1])}))
                 for row in due])
    return len(due)


# The API's side ------------------------------------------------------------------------------

@dataclass(frozen=True)
class Report:
    """What an email service said about one of our emails, in AdAura's own words."""

    delivery_id: UUID
    message_id: str
    outcome: Literal["delivered", "bounced", "complained", "failed"]
    permanent: bool
    address: str = field(repr=False)


@dataclass(frozen=True)
class Unsubscribed:
    kind: str
    business_name: str


@dataclass(frozen=True)
class Preferences:
    occasions: bool
    address_blocked: bool  # the mailbox refused an email or reported one as spam


class EmailStore(Protocol):
    async def report(self, report: Report) -> bool: ...

    async def unsubscribe(self, token: str) -> Unsubscribed | None: ...

    async def preferences(self, member: Member) -> Preferences: ...

    async def choose(self, member: Member, kind: Kind, enabled: bool) -> Preferences: ...


class PostgresEmailStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def _one(self, query: str, values: tuple[Any, ...]) -> tuple[Any, ...] | None:
        async with self._pool.connection() as conn, conn.transaction():
            return await (await conn.execute(query, values)).fetchone()

    async def report(self, report: Report) -> bool:
        row = await self._one(
            "select adaura.record_email_report(%s, %s, %s, %s, %s)",
            (report.delivery_id, report.message_id, report.outcome, report.permanent,
             address_hash(report.address)))
        return bool(row and row[0])

    async def unsubscribe(self, token: str) -> Unsubscribed | None:
        row = await self._one("select kind, business_name from adaura.unsubscribe_email(%s)",
                              (token_hash(token),))
        return Unsubscribed(row[0], row[1]) if row else None

    async def preferences(self, member: Member) -> Preferences:
        async with tenant_read(self._pool, member) as conn:
            return await _preferences(conn, member)

    async def choose(self, member: Member, kind: Kind, enabled: bool) -> Preferences:
        async with tenant_transaction(self._pool, member) as conn:
            await conn.execute(
                "insert into adaura.email_preferences (business_id, user_id, kind, enabled)"
                " values (%s, %s, %s, %s) on conflict (business_id, user_id, kind)"
                " do update set enabled = excluded.enabled, updated_at = now()",
                (member.business_id, member.user_id, kind, enabled))
            return await _preferences(conn, member)


async def _preferences(conn: AsyncConnection, member: Member) -> Preferences:
    chosen, person = await together(
        conn,
        fetch_one(conn, "select enabled from adaura.email_preferences where kind = %s",
                  (OCCASIONS,)),
        fetch_one(conn, "select email from adaura.users where id = %s", (member.user_id,)))
    blocked = None
    if person and person[0]:
        blocked = await fetch_one(conn, "select adaura.email_blocked(%s)",
                                  (address_hash(person[0]),))
    return Preferences(chosen[0] if chosen else True, bool(blocked and blocked[0]))
