"""Occasion emails on the Supabase Cloud test project as the real runtime roles (D56, FR-038).

The hourly check and the sender run as ``adaura_worker``; choices, unsubscribe links and
delivery reports run as ``adaura_api``. Nothing leaves this computer: a fixture sender keeps the
emails, and the seeded addresses are labels of Resend's own test mailbox.
"""

import asyncio
import re
import time
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.email import EmailError, EmailSender
from adaura.adapters.email.local import FixtureSender
from adaura.adapters.email_deliveries import (
    OCCASIONS,
    PostgresEmailStore,
    Report,
    Unsubscribed,
    queue_due,
)
from adaura.adapters.occasions import PostgresOccasionStore, handled_occasions
from adaura.adapters.tenancy import Member, business_transaction, tenant_transaction
from adaura.domain.planning.occasions import CustomInput, Region
from adaura.workers.email import EmailWorker
from adaura.workers.occasion_emails import Site, scan_occasion_emails
from tests.fixtures.tenants import Tenants, build_tenants, seed, tombstone
from tests.integration import test_planning_cloud as planning
from tests.integration.processes import FIXTURE_AI, own_queue

pytestmark = pytest.mark.integration
urls = planning.urls
member_of = planning.member_of
SITE = Site("https://app.example", "1 Test Street, Lahore")
Pool = AsyncConnectionPool


@pytest.fixture
def tenants(urls: tuple[str, str, str]) -> Iterator[Tenants]:
    seeded = build_tenants("delivered+{name}@resend.dev")
    asyncio.run(seed(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)
    yield seeded
    asyncio.run(tombstone(urls[0], seeded), loop_factory=asyncio.SelectorEventLoop)


class Desk:
    """Business A with its shop anniversary ten days away, in a place where it is morning."""

    def __init__(self, api: Pool, worker: Pool, t: Tenants, owner: Member) -> None:
        self.api, self.worker, self.t, self.owner = api, worker, t, owner
        self.store = PostgresEmailStore(api)

    async def scan(self) -> dict[str, int]:
        return await scan_occasion_emails(self.worker, SITE, only={self.owner.business_id})

    async def rows(self) -> dict[UUID, dict[str, Any]]:
        """The business's emails, by recipient."""
        async with business_transaction(self.worker, self.owner.business_id) as conn:
            found = await (await conn.execute(
                "select recipient_user_id, id, status, attempts, message_id, last_code, content,"
                " unsubscribe_hash from adaura.email_deliveries")).fetchall()
        return {r[0]: dict(zip(("id", "status", "attempts", "message_id", "code", "content",
                                "hash"), r[1:], strict=True)) for r in found}

    async def send(self, delivery: UUID, sender: EmailSender) -> str:
        return await EmailWorker(self.worker, sender, spacing=0).run(self.owner.business_id,
                                                                     delivery)

    async def change(self, delivery: UUID, assignment: str) -> None:
        async with business_transaction(self.worker, self.owner.business_id) as conn:
            await conn.execute(
                f"update adaura.email_deliveries set {assignment} where id = %s",  # noqa: S608
                (delivery,))


@asynccontextmanager
async def desk(api: Pool, worker: Pool, t: Tenants) -> AsyncIterator[Desk]:
    owner = await member_of(api, t, "a", "u1")
    store = PostgresOccasionStore(api)
    now = datetime.now(UTC)
    offset = 10 - now.hour  # ten in the morning; Etc names have the opposite sign
    zone = f"Etc/GMT{-offset:+d}" if offset else "Etc/GMT"
    await store.save_settings(owner, Region.PK, zone, 0)
    on = (now + timedelta(hours=offset)).date() + timedelta(days=10)
    await store.create_custom(owner, CustomInput("Shop anniversary", on, None, None, (), 14, None))
    yield Desk(api, worker, t, owner)


def token_of(content: dict[str, str]) -> str:
    found = re.search(r"token=([A-Za-z0-9_-]+)$", content["unsubscribe_url"])
    assert found
    return found.group(1)


def test_the_check_writes_one_email_for_each_planner_once(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        async with desk(api, worker, t) as d:
            editor, viewer = await member_of(api, t, "a", "u2"), await member_of(api, t, "a", "u3")
            other = await member_of(api, t, "b", "u4")
            # Two checks at the same moment, then a third: one email each, never two.
            both = await asyncio.gather(d.scan(), d.scan())
            assert sorted(r["emails"] for r in both) == [0, 2]
            assert (await d.scan())["emails"] == 0

            rows = await d.rows()
            assert set(rows) == {d.owner.user_id, editor.user_id}
            assert viewer.user_id not in rows
            tokens = set()
            for row in rows.values():
                assert row["status"] == "queued" and row["attempts"] == 0
                assert "Shop anniversary" in row["content"]["text"]
                assert "Acceptance business A" in row["content"]["text"]
                token = token_of(row["content"])
                assert token != row["hash"]
                tokens.add(token)
            assert len(tokens) == 2
            async with business_transaction(worker, d.owner.business_id) as conn:
                assert await handled_occasions(conn, "email")

            # Business B sees none of it, and the API role cannot read emails at all.
            async with business_transaction(worker, other.business_id) as conn:
                seen = await (await conn.execute(
                    "select count(*) from adaura.email_deliveries")).fetchone()
            assert seen == (0,)
            for table in ("email_deliveries", "email_suppressions"):
                with pytest.raises(pg_errors.InsufficientPrivilege):
                    async with tenant_transaction(api, d.owner) as conn:
                        await conn.execute(f"select 1 from adaura.{table}")  # noqa: S608

    planning.run(urls, scenario, tenants)


def test_nothing_is_written_at_night_or_when_nobody_wants_it(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        async with desk(api, worker, t) as d:
            night = datetime.now(UTC) + timedelta(hours=12)
            only = {d.owner.business_id}
            assert (await scan_occasion_emails(worker, SITE, night, only))["emails"] == 0
            people = [d.owner, await member_of(api, t, "a", "u2")]
            for person in people:
                assert (await d.store.choose(person, OCCASIONS, False)).occasions is False
            assert (await d.scan())["emails"] == 0
            # Somebody turns them on again: the occasion was not used up.
            await d.store.choose(d.owner, OCCASIONS, True)
            assert (await d.scan())["emails"] == 1

    planning.run(urls, scenario, tenants)


def test_an_occasion_with_a_plan_is_left_out(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        async with desk(api, worker, t) as d:
            campaign = await planning.campaign_for(api, urls[2], d.owner)
            occasion = str(uuid4())
            planned = {"occasion": {"occasion_id": occasion, "occurrence": "1448"}}
            for brief in (planned, {"occasion": None}, planned):
                async with tenant_transaction(api, d.owner) as conn:
                    await conn.execute(
                        "insert into adaura.plan_versions (business_id, campaign_id, source,"
                        " brief, starts_on, ends_on, budget_minor, budget_kind, currency,"
                        " fingerprint) values (%s, %s, 'edited', %s, current_date + 1,"
                        " current_date + 2, 1, 'lifetime', 'PKR', repeat('a', 64))",
                        (d.owner.business_id, campaign, Jsonb(brief)))
                async with business_transaction(worker, d.owner.business_id) as conn:
                    found = await handled_occasions(conn, "email")
                    # The newest plan counts: dropping the occasion makes it due again.
                    assert ((occasion, "1448") in found) is (brief["occasion"] is not None)
            # So does deleting the campaign (D66).
            campaigns = PostgresCampaignStore(api)
            asked = await campaigns.deletion(d.owner, campaign)
            assert asked is not None
            await campaigns.delete(d.owner, campaign, asked.revision)
            async with business_transaction(worker, d.owner.business_id) as conn:
                assert (occasion, "1448") not in await handled_occasions(conn, "email")

    planning.run(urls, scenario, tenants)


def test_an_email_is_sent_once_and_its_words_are_removed(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        async with desk(api, worker, t) as d:
            await d.scan()
            mine = (await d.rows())[d.owner.user_id]["id"]
            assert await queue_due(worker, datetime.now(UTC)) >= 2
            sender = FixtureSender()
            # The same message delivered twice at once.
            both = await asyncio.gather(d.send(mine, sender), d.send(mine, sender))
            assert sorted(both) == ["duplicate", "sent"]
            assert await d.send(mine, sender) == "duplicate"
            [email] = sender.sent
            assert email.to == f"delivered+u1.{t.suffix}@resend.dev"
            row = (await d.rows())[d.owner.user_id]
            assert (row["status"], row["content"]) == ("sent", None)

            # Another business cannot send it either.
            other = await member_of(api, t, "b", "u4")
            theirs = (await d.rows())[(await member_of(api, t, "a", "u2")).user_id]["id"]
            work = EmailWorker(worker, sender, spacing=0)
            assert await work.run(other.business_id, theirs) == "duplicate"

    planning.run(urls, scenario, tenants)


def test_the_queue_delivers_an_email_to_the_batch_worker(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    """The whole path with real processes: the email's outbox row, the scheduler, Redis and the
    batch worker, which keeps the email instead of sending it."""
    with own_queue({**FIXTURE_AI, "ADAURA_EMAIL_PROVIDER": "fixture"}) as queue:
        queue.start_workers("batch")

        async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
            async with desk(api, worker, t) as d:
                await d.scan()
                assert await queue_due(worker, datetime.now(UTC)) >= 2
                deadline = time.monotonic() + 120
                while True:
                    rows = await d.rows()
                    if {row["status"] for row in rows.values()} == {"sent"}:
                        break
                    assert time.monotonic() < deadline, rows
                    await asyncio.sleep(1)
                assert len(rows) == 2
                assert all(row["attempts"] == 1 and row["content"] is None
                           and row["message_id"].startswith("fixture-") for row in rows.values())

        planning.run(urls, scenario, tenants)


def test_a_failed_try_waits_and_a_lost_worker_is_replaced(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        async with desk(api, worker, t) as d:
            await d.scan()
            mine = (await d.rows())[d.owner.user_id]["id"]
            sender = FixtureSender([EmailError("email_unavailable")])
            assert await d.send(mine, sender) == "retrying"
            row = (await d.rows())[d.owner.user_id]
            assert (row["status"], row["code"]) == ("queued", "email_unavailable")
            assert row["content"] is not None
            assert await d.send(mine, sender) == "duplicate"  # not before its time

            # A worker that died in the middle: the row is offered again once the lease is over.
            await d.change(mine, "status = 'sending', lease_expires_at = now() + '1 minute'")
            assert await d.send(mine, sender) == "duplicate"
            await d.change(mine, "lease_expires_at = now() - interval '1 second'")
            assert await d.send(mine, sender) == "sent"
            assert len(sender.sent) == 1

    planning.run(urls, scenario, tenants)


def test_somebody_who_may_not_get_it_any_more_is_skipped(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        async with desk(api, worker, t) as d:
            await d.scan()
            editor = await member_of(api, t, "a", "u2")
            rows = await d.rows()
            sender = FixtureSender()
            # The Owner uses the link in the email, twice; the Editor becomes a Viewer.
            token = token_of(rows[d.owner.user_id]["content"])
            for _ in range(2):
                assert await d.store.unsubscribe(token) == Unsubscribed(
                    "occasions", "Acceptance business A")
            assert await d.store.unsubscribe("x" * 43) is None
            assert (await d.store.preferences(d.owner)).occasions is False
            assert (await d.store.preferences(editor)).occasions is True
            async with api.connection() as conn:
                await conn.execute(
                    "select adaura.project_clerk_membership(%s, %s, %s, 'viewer', %s)",
                    (f"orgmem_acc_a_u2_{t.suffix}", t.org("a"), t.user("u2"), datetime.now(UTC)))
            for row in rows.values():
                assert await d.send(row["id"], sender) == "skipped"
            assert sender.sent == []
            assert {r["status"] for r in (await d.rows()).values()} == {"skipped"}

    planning.run(urls, scenario, tenants)


def test_reports_move_an_email_forward_and_block_bad_addresses(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        async with desk(api, worker, t) as d:
            await d.scan()
            editor = await member_of(api, t, "a", "u2")
            rows = await d.rows()
            mine, theirs = rows[d.owner.user_id]["id"], rows[editor.user_id]["id"]

            async def report(delivery: UUID, outcome: Any, person: str, permanent: bool = False,
                             message: str = "re-1") -> bool:
                return await d.store.report(Report(
                    delivery, message, outcome, permanent,
                    f"Delivered+{person}.{t.suffix}@resend.dev"))

            async def status(person: Member) -> str:
                return str((await d.rows())[person.user_id]["status"])

            # A report about an email that was never tried, or is unknown, changes nothing.
            assert not await report(mine, "delivered", "u1")
            assert not await report(uuid4(), "complained", "u1")

            # The report arrives while the worker still waits for its answer.
            class Early(FixtureSender):
                async def send(self, message: Any) -> Any:
                    receipt = await super().send(message)
                    assert await report(mine, "delivered", "u1", message=receipt.message_id)
                    return receipt

            assert await d.send(mine, Early()) == "sent"
            assert await status(d.owner) == "delivered"
            real = (await d.rows())[d.owner.user_id]["message_id"]
            assert not await report(mine, "complained", "u1", message="someone-elses")
            # A complaint after delivery counts; a late "delivered" does not undo it.
            assert await report(mine, "complained", "u1", message=real)
            assert await report(mine, "delivered", "u1", message=real)
            assert await status(d.owner) == "complained"
            choice = await d.store.preferences(d.owner)
            assert (choice.occasions, choice.address_blocked) == (False, True)

            # A full mailbox is not blocked; one that does not exist is.
            assert await d.send(theirs, FixtureSender()) == "sent"
            real = (await d.rows())[editor.user_id]["message_id"]
            assert await report(theirs, "bounced", "u2", message=real)
            assert not (await d.store.preferences(editor)).address_blocked
            assert await report(theirs, "bounced", "u2", permanent=True, message=real)
            assert (await d.store.preferences(editor)).address_blocked

            # Nobody is left to write to, so a new occasion is not used up.
            await PostgresOccasionStore(api).create_custom(d.owner, CustomInput(
                "Another day", date.today() + timedelta(days=9), None, None, (), 14, None))
            assert (await d.scan())["emails"] == 0

    planning.run(urls, scenario, tenants)


def test_a_member_changes_only_their_own_choice(
    urls: tuple[str, str, str], tenants: Tenants
) -> None:
    async def scenario(api: Pool, worker: Pool, t: Tenants) -> None:
        owner, editor = await member_of(api, t, "a", "u1"), await member_of(api, t, "a", "u2")
        store = PostgresEmailStore(api)
        await store.choose(editor, OCCASIONS, False)
        with pytest.raises(pg_errors.InsufficientPrivilege):
            async with tenant_transaction(api, owner) as conn:
                await conn.execute(
                    "insert into adaura.email_preferences (business_id, user_id, kind, enabled)"
                    " values (%s, %s, 'occasions', true)", (owner.business_id, editor.user_id))
        async with tenant_transaction(api, owner) as conn:
            changed = await conn.execute("update adaura.email_preferences set enabled = true")
            assert changed.rowcount == 0
        assert (await store.preferences(editor)).occasions is False
        # The same person's other business has its own choice.
        elsewhere = await member_of(api, t, "b", "u1")
        await store.choose(owner, OCCASIONS, False)
        assert (await store.preferences(elsewhere)).occasions is True

    planning.run(urls, scenario, tenants)
