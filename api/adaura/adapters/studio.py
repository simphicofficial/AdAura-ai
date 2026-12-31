"""Studio actions on one item, through RLS (FR-048, FR-049, FR-062 to FR-065, FR-094; D43).

``PostgresStudioStore.start`` is the one way any action begins. In one transaction it locks
the campaign, the set and the item, checks them, plans the action (``domain/creative/studio``),
admits a paid one (caps, provider, quoted rate), queues the job, holds the credits and writes
the operation row. A refusal at any step leaves nothing behind. ``accept`` begins the action
a review recommends through the same steps and stores the acceptance with it (FR-076).

The worker (``workers/studio.py``) ends the operation with one new version or a reason. The
helpers for it are at the bottom and take a connection opened with ``business_transaction``.

What must stay true:

* Lock order: campaign, then set, then item. Storing a version locks the item row inside the
  database, so every writer here takes the campaign lock first (``load_item_job(lock=True)``).
* Every version is written by the worker, never by the API (D43): one writer keeps "every
  stored version was checked" true.
* History is read-only and works in every campaign state, for stale sets too (FR-094).
"""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import Snapshot, load_snapshot
from adaura.adapters.generations import (
    MODEL_ORIGINS,
    VERSION_COLUMNS,
    VERSION_FROM,
    GenerationSet,
    Version,
    audit,
    load_item,
    load_set,
    load_version,
    open_set,
    version_of,
)
from adaura.adapters.item_operations import (
    Operation,
    insert_operation,
    item_running,
    load_operation,
    operation_for_job,
)
from adaura.adapters.jobs import enqueue_job
from adaura.adapters.postgres import fetch_all, together
from adaura.adapters.quotes import PaidGate, admit, hold
from adaura.adapters.review_store import (
    open_recommendation,
    recommendation_args,
    record_decision,
)
from adaura.adapters.reviews import load_review
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.campaigns.campaigns import Cursor, Objective
from adaura.domain.campaigns.jobs import QueuePool, RetryPolicy
from adaura.domain.creative.format_rules import PROFILE, Copy
from adaura.domain.creative.generation import (
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    SetStatus,
)
from adaura.domain.creative.studio import (
    Action,
    Context,
    ItemFacts,
    Planned,
    Work,
    check_item,
    operation_key,
    plan_action,
    work_for,
)

ITEM_KIND = "creative.item_action"
# A paid action calls a model; a free one only draws, copies or checks.
GENERATE_TASK = "adaura.creative.item_generate"
RENDER_TASK = "adaura.creative.item_render"
ITEM_POLICY = RetryPolicy(max_attempts=3)
DELIVERED = (SetStatus.COMPLETE, SetStatus.PARTIAL)
HISTORY_PAGE = 50
MAX_HISTORY_PAGE = 200


async def item_versions(conn: AsyncConnection, business_id: UUID,
                        item_id: UUID) -> dict[UUID, Version]:
    """Every version of an item, in one read. An item holds at most 50."""
    cursor = await conn.execute(
        f"select {VERSION_COLUMNS} {VERSION_FROM}"  # noqa: S608 -- constant text, values bound
        " where v.business_id = %s and v.item_id = %s order by v.number",
        (PROFILE, business_id, item_id))
    return {row[0]: version_of(row) for row in await cursor.fetchall()}


# API store ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Started:
    operation_id: UUID
    job_id: UUID
    work: Work
    # Held for the action; 0 for a free one or a rate of zero.
    credits: int
    # What of the version it replaces the result will not carry: "overlay", "crop".
    dropped: tuple[str, ...]


@dataclass(frozen=True)
class HistoryEntry:
    """One version, with where it belongs and what made it."""

    version: Version
    kind: ItemKind
    slot: int
    set_id: UUID
    set_status: SetStatus
    # The version its item shows now.
    shown: bool
    # Its set was made from the campaign as it stands now.
    current: bool
    # The studio action that made it; None for a version a generation set delivered.
    action: Action | None
    operation_id: UUID | None


@dataclass(frozen=True)
class HistoryPage:
    entries: tuple[HistoryEntry, ...]
    next_cursor: Cursor | None


_HISTORY = (
    f"select {VERSION_COLUMNS}, i.kind, i.slot, i.set_id, s.status, s.input_fingerprint,"  # noqa: S608 -- constant text, values bound
    " i.current_version_id, o.action, o.id"
    f" {VERSION_FROM}"
    " join adaura.creative_items i on i.business_id = v.business_id and i.id = v.item_id"
    " join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id"
    " left join adaura.item_operations o on o.business_id = v.business_id"
    "   and o.result_version_id = v.id"
    " where v.business_id = %s and s.campaign_id = %s")
_NEWEST_FIRST = " order by v.created_at desc, v.id desc"


def _entry(row: Sequence[Any], fingerprint: str | None) -> HistoryEntry:
    version = version_of(row)
    extra = row[len(row) - 8:]
    return HistoryEntry(
        version=version, kind=ItemKind(extra[0]), slot=int(extra[1]), set_id=extra[2],
        set_status=SetStatus(extra[3]), shown=extra[5] == version.id,
        current=extra[3] != SetStatus.STALE.value and extra[4] == fingerprint,
        action=Action(extra[6]) if extra[6] else None, operation_id=extra[7])


class StudioStore(Protocol):
    async def start(self, member: Member, campaign_id: UUID, set_id: UUID, item_id: UUID,
                    action: Action, args: Mapping[str, Any], expected_version: int,
                    gate: Callable[[Work], PaidGate]) -> Started: ...

    async def accept(self, member: Member, campaign_id: UUID, review_id: UUID,
                     gate: Callable[[Work], PaidGate]) -> Started: ...

    async def history(self, member: Member, campaign_id: UUID, set_id: UUID,
                      item_id: UUID) -> list[HistoryEntry] | None: ...

    async def content_history(self, member: Member, campaign_id: UUID, after: Cursor | None,
                              limit: int = HISTORY_PAGE) -> HistoryPage | None: ...


class PostgresStudioStore:
    def __init__(self, pool: AsyncConnectionPool,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self._pool = pool
        self._clock = clock

    async def start(self, member: Member, campaign_id: UUID, set_id: UUID, item_id: UUID,
                    action: Action, args: Mapping[str, Any], expected_version: int,
                    gate: Callable[[Work], PaidGate]) -> Started:
        """Begin any action on an item. ``gate`` gives the paid checks for the work the
        action turns out to mean: a picture and a text come from different providers."""
        async with tenant_transaction(self._pool, member) as conn:
            return await self._begin(conn, member, campaign_id, set_id, item_id, action, args,
                                     expected_version, gate)

    async def accept(self, member: Member, campaign_id: UUID, review_id: UUID,
                     gate: Callable[[Work], PaidGate]) -> Started:
        """Accept a review's recommendation (FR-076): begin the paid action it names, on the
        item it is about and with the words the review stored, and store the acceptance in
        the same transaction. A refusal (no credits, a changed rate, another action running)
        stores no decision, so the member can decide again."""
        business_id = member.business_id
        async with tenant_transaction(self._pool, member) as conn:
            review = await load_review(conn, business_id, review_id)
            version = (await load_version(conn, business_id, review.version_id)
                       if review is not None and review.campaign_id == campaign_id else None)
            loaded = (await load_item(conn, business_id, version.item_id)
                      if version is not None else None)
            if loaded is None:
                raise GenerationRefused("not_found")
            return await self._begin(conn, member, campaign_id, loaded[1], loaded[0].id,
                                     Action.RECOMMENDATION, {}, None, gate, review_id)

    async def _begin(self, conn: AsyncConnection, member: Member, campaign_id: UUID,
                     set_id: UUID, item_id: UUID, action: Action, args: Mapping[str, Any],
                     expected_version: int | None, gate: Callable[[Work], PaidGate],
                     review_id: UUID | None = None) -> Started:
        """The steps every action shares. With ``review_id`` the action carries out that
        review's recommendation: what to do comes from the stored review, and the version the
        member is looking at is the one the review is of."""
        business_id = member.business_id
        snapshot, found = await open_set(conn, member, campaign_id, set_id)
        loaded = await load_item(conn, business_id, item_id, lock=True)
        if loaded is None or loaded[1] != set_id:
            raise GenerationRefused("not_found")
        item = loaded[0]
        if review_id is not None:
            # With the item locked, the version it shows cannot move before the decision is
            # stored.
            args = recommendation_args(await open_recommendation(
                conn, business_id, campaign_id, review_id, item.current_version_id))
        # The wrong kind of item is reported before anything about its state.
        work_for(action, item.kind, args.get("kind"))
        versions = await item_versions(conn, business_id, item_id)
        shown = versions.get(item.current_version_id) if item.current_version_id else None
        number = shown.number if shown else None
        check_item(ItemFacts(found.status, item, number,
                             await item_running(conn, business_id, item_id), len(versions)),
                   expected_version if expected_version is not None else number or 0)
        assert shown is not None
        planned = plan_action(action, args, Context(
            item.kind, shown, versions, Objective(snapshot.objective)))
        spec = planned.spec
        quote = (await admit(conn, business_id, spec.operation, gate(planned.work),
                             self._clock()) if spec.operation else None)
        job_id = await enqueue_job(
            conn, business_id=business_id, kind=ITEM_KIND, subject_id=item_id,
            pool=QueuePool.INTERACTIVE,
            task_name=GENERATE_TASK if spec.paid else RENDER_TASK,
            description=spec.description, created_by=member.user_id,
            payload={"item_id": str(item_id)}, policy=ITEM_POLICY)
        held = (await hold(conn, operation_key(job_id), quote, job_id, member.user_id)
                if quote is not None else None)
        operation_id = await insert_operation(
            conn, business_id, campaign_id, set_id, item_id, job_id, action, shown.id,
            planned.params, review_id)
        if review_id is not None:
            await record_decision(conn, business_id, campaign_id, review_id, "accepted",
                                  operation_id)
        credits = held.quoted_credits if held is not None else 0
        details = _audit_details(planned, set_id, item_id, shown.number, job_id, credits)
        if review_id is not None:
            details["review_id"] = str(review_id)
        await audit(conn, member, f"content.{action.value}_requested", campaign_id, details)
        return Started(operation_id, job_id, planned.work, credits, planned.dropped)

    async def history(self, member: Member, campaign_id: UUID, set_id: UUID,
                      item_id: UUID) -> list[HistoryEntry] | None:
        """Every version of one item, newest first. None when the item is not in that set of
        that campaign."""
        async with tenant_read(self._pool, member) as conn:
            snapshot, rows = await together(
                conn, load_snapshot(conn, member.business_id, campaign_id),
                fetch_all(conn,
                          _HISTORY + " and i.set_id = %s and v.item_id = %s" + _NEWEST_FIRST,
                          (PROFILE, member.business_id, campaign_id, set_id, item_id)))
        if snapshot is None or not rows:
            return None  # a delivered item always has a version; an empty slot has no history
        return [_entry(row, snapshot.state.fingerprint) for row in rows]

    async def content_history(self, member: Member, campaign_id: UUID, after: Cursor | None,
                              limit: int = HISTORY_PAGE) -> HistoryPage | None:
        """Every version the campaign ever held, across all its sets, newest first, one page
        at a time. Works in any campaign state and for stale sets (FR-065, FR-094)."""
        size = min(max(limit, 1), MAX_HISTORY_PAGE)
        async with tenant_read(self._pool, member) as conn:
            snapshot, rows = await together(
                conn, load_snapshot(conn, member.business_id, campaign_id),
                fetch_all(
                    conn,
                    _HISTORY + " and (%s::timestamptz is null or (v.created_at, v.id) < (%s, %s))"
                    + _NEWEST_FIRST + " limit %s",
                    (PROFILE, member.business_id, campaign_id,
                     after.updated_at if after else None, after.updated_at if after else None,
                     after.id if after else None, size + 1)))
        if snapshot is None:
            return None
        entries = tuple(_entry(row, snapshot.state.fingerprint) for row in rows[:size])
        last = entries[-1].version if len(rows) > size else None
        return HistoryPage(entries, Cursor(last.created_at, last.id) if last else None)


def _audit_details(planned: Planned, set_id: UUID, item_id: UUID, version: int, job_id: UUID,
                   credits: int) -> dict[str, Any]:
    """What the audit log keeps of a request. A member's own words are in the operation row;
    the log carries what was asked, not the text."""
    return {"set_id": str(set_id), "item_id": str(item_id), "version": version,
            "job_id": str(job_id), "work": planned.work.value, "credits": credits,
            "dropped": list(planned.dropped)}


# Worker side: inside business_transaction, with no acting user. --------------------------------


@dataclass(frozen=True)
class ItemJob:
    """Everything one attempt at an operation is judged against, read in one go."""

    operation: Operation
    snapshot: Snapshot | None
    set: GenerationSet | None
    item: Item | None
    versions: dict[UUID, Version]

    @property
    def blocker(self) -> str | None:
        """Why the operation may not finish now, if it may not. Checked before any cost and
        again, under the locks, before the result is stored."""
        if self.snapshot is None or self.set is None or self.item is None:
            return "gone"
        state = self.snapshot.state
        if (not state.editable or self.set.status not in DELIVERED
                or state.fingerprint != self.set.input_fingerprint):
            return "inputs_changed"
        if (self.item.status is not ItemStatus.READY
                or self.item.current_version_id != self.operation.base_version_id
                or self.operation.base_version_id not in self.versions):
            return "stale_version"
        return None

    @property
    def shown(self) -> Version:
        return self.versions[self.operation.base_version_id]

    @property
    def work(self) -> Work:
        assert self.item is not None
        return work_for(self.operation.action, self.item.kind,
                        self.operation.params.get("kind"))

    @property
    def objective(self) -> Objective:
        assert self.snapshot is not None
        return Objective(self.snapshot.objective)


async def load_item_job(conn: AsyncConnection, business_id: UUID, job_id: UUID, *,
                        lock: bool = False) -> ItemJob | None:
    """The operation a job runs, with its campaign, set and item. ``lock`` takes the three
    rows in the one allowed order, for the transaction that stores the result."""
    operation = await operation_for_job(conn, business_id, job_id)
    if operation is None:
        return None
    snapshot = await load_snapshot(conn, business_id, operation.campaign_id, lock=lock)
    found = await load_set(conn, business_id, operation.set_id, lock=lock)
    loaded = await load_item(conn, business_id, operation.item_id, lock=lock)
    if lock:
        # Read again now that nothing can change it under us.
        fresh = await load_operation(conn, business_id, operation.id)
        assert fresh is not None
        operation = fresh
    versions = await item_versions(conn, business_id, operation.item_id)
    return ItemJob(operation, snapshot, found, loaded[0] if loaded else None, versions)


async def other_hashes(conn: AsyncConnection, business_id: UUID, set_id: UUID,
                       item_id: UUID) -> list[str]:
    """The pictures a model delivered for the other items of a set. An edit is compared with
    these: it is meant to resemble its own item, never a sibling."""
    cursor = await conn.execute(
        "select v.phash from adaura.creative_versions v"
        " join adaura.creative_items i on i.business_id = v.business_id and i.id = v.item_id"
        " where v.business_id = %s and i.set_id = %s and i.kind = 'visual' and i.id <> %s"
        " and v.origin = any(%s) and v.phash is not null",
        (business_id, set_id, item_id, list(MODEL_ORIGINS)))
    return [row[0] for row in await cursor.fetchall()]


async def sibling_texts(conn: AsyncConnection, business_id: UUID, set_id: UUID,
                        item_id: UUID) -> list[str]:
    """What the other text items of a set show now, as a reader sees them."""
    cursor = await conn.execute(
        "select v.copy from adaura.creative_items i"
        " join adaura.creative_versions v"
        "   on v.business_id = i.business_id and v.id = i.current_version_id"
        " where i.business_id = %s and i.set_id = %s and i.kind = 'copy' and i.id <> %s"
        " and i.status = 'ready' and v.copy is not null",
        (business_id, set_id, item_id))
    return [Copy.from_document(dict(row[0])).text for row in await cursor.fetchall()]


async def accent_of(conn: AsyncConnection, business_id: UUID, campaign_id: UUID) -> str | None:
    """The brand colour overlays are drawn in, from the campaign's brand snapshot."""
    cursor = await conn.execute(
        "select v.snapshot ->> 'accent_color' from adaura.campaigns c"
        " join adaura.brand_versions v"
        "   on v.business_id = c.business_id and v.id = c.brand_version_id"
        " where c.business_id = %s and c.id = %s", (business_id, campaign_id))
    row = await cursor.fetchone()
    return row[0] if row else None


__all__ = [
    "GENERATE_TASK", "HISTORY_PAGE", "ITEM_KIND", "ITEM_POLICY", "MAX_HISTORY_PAGE",
    "RENDER_TASK", "HistoryEntry", "HistoryPage", "ItemJob", "PostgresStudioStore", "Started",
    "StudioStore", "accent_of", "item_versions", "load_item_job", "other_hashes",
    "sibling_texts",
]
