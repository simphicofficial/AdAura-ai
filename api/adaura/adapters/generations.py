"""Generation sets through RLS (FR-041, FR-043 to FR-061; D34, D36, D40).

API commands run in the member's tenant context and lock the campaign row first, so a set and
the campaign's inputs cannot disagree at the moment of a request:

- ``request`` asks for a new set. In one transaction it checks the campaign, admits the paid
  request (caps, providers, quoted rates, balance), enqueues the job, holds one credit hold per
  visual slot and one for the copy set, writes the set and its slots, and moves the campaign to
  ``generating``.
- ``retry_missing`` reopens the failed slots of a delivered set under a new job, holding only
  what is retried.

Both wait while an item of the campaign is being worked on (``item_in_progress``), so a paid
result is never thrown away because the set changed under it. Actions on one delivered item
(regenerate, edit, crop, overlay, restore) are in ``adapters/studio.py``; ``open_set`` here
is the check every change to a delivered set shares.

The database guards the same rules again: only a member can ask for a set or reopen a slot,
and only the worker can write a version, a format check or an outcome.

Worker helpers take a connection opened with ``business_transaction``.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID, uuid4

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.content_state import (
    Mark,
    Snapshot,
    content_approved,
    item_marks,
    load_snapshot,
    reviewable_exists,
)
from adaura.adapters.credits import held_for_job, settle_credits
from adaura.adapters.item_operations import Operation, latest_operations, running_operations
from adaura.adapters.jobs import enqueue_job
from adaura.adapters.postgres import together
from adaura.adapters.quotes import SetGate, SetQuote, admit_set, hold_set, quote_set
from adaura.adapters.tenancy import Member, business_transaction, tenant_read, tenant_transaction
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.campaigns.jobs import QueuePool, RetryPolicy
from adaura.domain.creative.format_rules import PROFILE, Finding
from adaura.domain.creative.generation import (
    COPY_VARIANTS,
    STAGE_GENERATING,
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    Missing,
    SetRequest,
    SetStatus,
    Treatment,
    check_can_generate,
    missing,
    outcome,
    ready_count,
    treatments,
)
from adaura.domain.creative.overlays import Overlay
from adaura.domain.creative.selection import stage_after
from adaura.domain.creative.studio import Crop
from adaura.domain.planning.plans import Brief, from_document

SET_KIND = "creative.generate_set"
SET_TASK = "adaura.creative.generate_set"
GRAPH_NAME = "creative_generation"
GRAPH_VERSION = "1"
# Rate limits, timeouts and outages are retried; a slot's own two attempts are counted apart.
SET_POLICY = RetryPolicy(max_attempts=3)
MAX_SETS = 20
# Origins of a picture a model made, as opposed to one our code drew on.
MODEL_ORIGINS = ("generated", "repaired", "regenerated", "instructed", "recommendation")

_SET_COLUMNS = ("id, campaign_id, plan_version_id, fitting_id, brand_version,"
                " input_fingerprint, target_visuals, tones, language, scene, status,"
                " failure_code, job_id, requested_by, revision, created_at, updated_at")
_ITEM_COLUMNS = ("id, kind, slot, treatment, status, attempts, failure_code,"
                 " current_version_id, revision")
# A version with its format check. Every read of a version uses these two, so a column is
# added in one place; ``version_of`` reads them by position. ``VERSION_FROM`` takes the format
# profile as its first bound value.
VERSION_COLUMNS = ("v.id, v.item_id, v.number, v.origin, v.parent_version_id, v.asset_id,"
                   " v.phash, v.width, v.height, v.aspect, v.copy, v.overlays, v.model,"
                   " v.prompt_version, v.operation_key, v.job_id, v.created_at, f.outcome,"
                   " f.findings, v.crop, v.created_by")
VERSION_FROM = ("from adaura.creative_versions v"
                " left join adaura.format_checks f on f.business_id = v.business_id"
                "   and f.version_id = v.id and f.profile = %s")
_VERSION = f"select {VERSION_COLUMNS} {VERSION_FROM}"  # noqa: S608 -- constants only


@dataclass(frozen=True)
class GenerationSet:
    id: UUID
    campaign_id: UUID
    plan_version_id: UUID
    fitting_id: UUID | None
    brand_version: int
    input_fingerprint: str
    target_visuals: int
    tones: tuple[str, ...]
    language: str
    scene: str | None
    status: SetStatus
    failure_code: str | None
    job_id: UUID
    requested_by: UUID
    revision: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class Version:
    id: UUID
    item_id: UUID
    number: int
    origin: str
    parent_version_id: UUID | None
    asset_id: UUID | None
    phash: str | None
    width: int | None
    height: int | None
    aspect: str | None
    copy: dict[str, Any] | None
    overlays: tuple[Overlay, ...]
    model: str | None
    prompt_version: str | None
    operation_key: str
    job_id: UUID
    created_at: datetime
    check_outcome: str | None
    check_findings: tuple[dict[str, Any], ...]
    # The part of its source picture a cropped version shows; None is the whole picture.
    crop: Crop | None = None
    # The member whose request made it.
    created_by: UUID | None = None


@dataclass(frozen=True)
class SetSummary:
    set: GenerationSet
    visuals_ready: int
    copy_ready: int
    # Made from the campaign as it stands now.
    current: bool


@dataclass(frozen=True)
class SetDetail:
    set: GenerationSet
    items: tuple[Item, ...]
    versions: dict[UUID, Version]
    current: bool
    editable: bool
    missing: Missing
    # The price of "retry missing", when there is something to retry.
    retry_quote: SetQuote | None
    # The newest studio action on each item that has had one, by item.
    operations: dict[UUID, Operation] = field(default_factory=dict)
    # The latest review and the selection, for each item that has either, by item.
    marks: dict[UUID, Mark] = field(default_factory=dict)

    @property
    def visuals_ready(self) -> int:
        return ready_count(self.items, ItemKind.VISUAL)

    @property
    def copy_ready(self) -> int:
        return ready_count(self.items, ItemKind.COPY)


def set_of(row: tuple[Any, ...]) -> GenerationSet:
    return GenerationSet(
        id=row[0], campaign_id=row[1], plan_version_id=row[2], fitting_id=row[3],
        brand_version=int(row[4]), input_fingerprint=row[5], target_visuals=int(row[6]),
        tones=tuple(row[7] or ()), language=row[8], scene=row[9], status=SetStatus(row[10]),
        failure_code=row[11], job_id=row[12], requested_by=row[13], revision=int(row[14]),
        created_at=row[15], updated_at=row[16])


def item_of(row: tuple[Any, ...]) -> Item:
    return Item(id=row[0], kind=ItemKind(row[1]), slot=int(row[2]),
                treatment=Treatment(row[3]) if row[3] else None, status=ItemStatus(row[4]),
                attempts=int(row[5]), failure_code=row[6], current_version_id=row[7],
                revision=int(row[8]))


def version_of(row: Sequence[Any]) -> Version:
    return Version(
        id=row[0], item_id=row[1], number=int(row[2]), origin=row[3],
        parent_version_id=row[4], asset_id=row[5], phash=row[6], width=row[7], height=row[8],
        aspect=row[9], copy=dict(row[10]) if row[10] is not None else None,
        overlays=tuple(Overlay.from_payload(o) for o in (row[11] or ())), model=row[12],
        prompt_version=row[13], operation_key=row[14], job_id=row[15], created_at=row[16],
        check_outcome=row[17], check_findings=tuple(row[18] or ()),
        crop=Crop.from_payload(row[19]) if row[19] else None, created_by=row[20])


# Shared reads ---------------------------------------------------------------------------------

# Whole statements are built here from constants only, so no call builds SQL where values are.
_SET_BY_ID = (f"select {_SET_COLUMNS} from adaura.generation_sets"  # noqa: S608
              " where business_id = %s and id = %s")
_SET_BY_ID_LOCKED = _SET_BY_ID + " for update"
_ITEM_BY_ID = (f"select {_ITEM_COLUMNS}, set_id from adaura.creative_items"  # noqa: S608
               " where business_id = %s and id = %s")
_ITEM_BY_ID_LOCKED = _ITEM_BY_ID + " for update"
_VERSIONS_BY_ID = _VERSION + " where v.business_id = %s and v.id = any(%s)"
_VERSION_BY_KEY = _VERSION + " where v.business_id = %s and v.operation_key = %s"

async def load_set(conn: AsyncConnection, business_id: UUID, set_id: UUID,
                   lock: bool = False) -> GenerationSet | None:
    cursor = await conn.execute(_SET_BY_ID_LOCKED if lock else _SET_BY_ID,
                                (business_id, set_id))
    row = await cursor.fetchone()
    return set_of(row) if row else None


async def load_items(conn: AsyncConnection, business_id: UUID,
                     set_id: UUID) -> tuple[Item, ...]:
    cursor = await conn.execute(
        f"select {_ITEM_COLUMNS} from adaura.creative_items"  # noqa: S608 -- constant column list, values bound
        " where business_id = %s and set_id = %s order by kind desc, slot",
        (business_id, set_id),
    )
    return tuple(item_of(row) for row in await cursor.fetchall())


async def load_item(conn: AsyncConnection, business_id: UUID, item_id: UUID,
                    lock: bool = False) -> tuple[Item, UUID] | None:
    """The slot and the set it belongs to."""
    cursor = await conn.execute(_ITEM_BY_ID_LOCKED if lock else _ITEM_BY_ID,
                                (business_id, item_id))
    row = await cursor.fetchone()
    return (item_of(row), row[9]) if row else None


async def load_versions(conn: AsyncConnection, business_id: UUID,
                        ids: Sequence[UUID]) -> dict[UUID, Version]:
    if not ids:
        return {}
    cursor = await conn.execute(_VERSIONS_BY_ID, (PROFILE, business_id, list(ids)))
    return {row[0]: version_of(row) for row in await cursor.fetchall()}


async def load_version(conn: AsyncConnection, business_id: UUID,
                       version_id: UUID) -> Version | None:
    return (await load_versions(conn, business_id, [version_id])).get(version_id)


async def version_by_key(conn: AsyncConnection, business_id: UUID,
                         operation_key: str) -> Version | None:
    """What a job already delivered under this key, so a rerun does no work twice."""
    cursor = await conn.execute(_VERSION_BY_KEY, (PROFILE, business_id, operation_key))
    row = await cursor.fetchone()
    return version_of(row) if row else None


async def audit(conn: AsyncConnection, member: Member, action: str, campaign_id: UUID,
                details: dict[str, Any]) -> None:
    """One audit row for a member's request about a campaign's content."""
    await conn.execute(
        "insert into adaura.audit_log"
        " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
        " values (%s, %s, %s::adaura.member_role, %s, 'campaign', %s, %s)",
        (member.business_id, member.user_id, member.role.value, action, str(campaign_id),
         Jsonb(details)),
    )


async def _set_stage(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                     stage: str, only_from: str | None = None) -> bool:
    cursor = await conn.execute(
        "update adaura.campaigns set stage = %s where business_id = %s and id = %s"
        " and (%s::text is null or stage = %s) returning id",
        (stage, business_id, campaign_id, only_from, only_from),
    )
    return await cursor.fetchone() is not None


# API store ------------------------------------------------------------------------------------

class GenerationStore(Protocol):
    async def quote(self, member: Member, campaign_id: UUID,
                    target_visuals: int) -> SetQuote | None: ...

    async def request(self, member: Member, campaign_id: UUID, wanted: SetRequest,
                      expected_revision: int, gate: SetGate) -> tuple[SetDetail, UUID]: ...

    async def recent(self, member: Member, campaign_id: UUID) -> list[SetSummary] | None: ...

    async def get(self, member: Member, campaign_id: UUID,
                  set_id: UUID) -> SetDetail | None: ...

    async def retry_missing(self, member: Member, campaign_id: UUID, set_id: UUID,
                            expected_revision: int, gate: SetGate) -> tuple[SetDetail, UUID]: ...


def _is_current(found: GenerationSet, snapshot: Snapshot) -> bool:
    return (found.status is not SetStatus.STALE
            and found.input_fingerprint == snapshot.state.fingerprint)


async def open_set(conn: AsyncConnection, member: Member, campaign_id: UUID,
                   set_id: UUID) -> tuple[Snapshot, GenerationSet]:
    """The campaign locked, then the set locked, with the checks every change to a
    delivered set shares. Callers lock an item only after this, never before."""
    snapshot = await load_snapshot(conn, member.business_id, campaign_id, lock=True)
    found = (await load_set(conn, member.business_id, set_id, lock=True)
             if snapshot is not None else None)
    if snapshot is None or found is None or found.campaign_id != campaign_id:
        raise GenerationRefused("not_found")
    if not snapshot.state.editable:
        raise GenerationRefused("content_locked")
    if found.status is SetStatus.RUNNING or snapshot.state.stage == STAGE_GENERATING:
        raise GenerationRefused("generation_in_progress")
    if not _is_current(found, snapshot):
        raise GenerationRefused("set_stale")
    return snapshot, found


async def _recent_sets(conn: AsyncConnection, business_id: UUID,
                       campaign_id: UUID) -> list[GenerationSet]:
    cursor = await conn.execute(
        f"select {_SET_COLUMNS} from adaura.generation_sets"  # noqa: S608 -- constant column list, values bound
        " where business_id = %s and campaign_id = %s"
        " order by created_at desc, id desc limit %s",
        (business_id, campaign_id, MAX_SETS),
    )
    return [set_of(row) for row in await cursor.fetchall()]


async def _ready_counts(conn: AsyncConnection, business_id: UUID,
                        campaign_id: UUID) -> dict[tuple[UUID, str], int]:
    """How many items of each kind are ready, for every set of the campaign."""
    cursor = await conn.execute(
        "select i.set_id, i.kind, count(*) from adaura.creative_items i"
        " join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id"
        " where i.business_id = %s and s.campaign_id = %s and i.status = 'ready'"
        " group by i.set_id, i.kind",
        (business_id, campaign_id),
    )
    return {(row[0], row[1]): int(row[2]) for row in await cursor.fetchall()}


async def _retry_quote(conn: AsyncConnection, business_id: UUID, absent: Missing,
                       offered: bool) -> SetQuote | None:
    """What "retry missing" would cost, when it can be asked for."""
    if not offered or absent.nothing:
        return None
    return await quote_set(conn, business_id, len(absent.visuals), copy=bool(absent.copy),
                           new=False)


async def load_detail(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                      set_id: UUID) -> SetDetail | None:
    """A set of the campaign as it stands now. None when there is no such set in it."""
    snapshot, found, items, marks = await together(
        conn,
        load_snapshot(conn, business_id, campaign_id),
        load_set(conn, business_id, set_id),
        load_items(conn, business_id, set_id),
        item_marks(conn, business_id, campaign_id, set_id),
    )
    if snapshot is None or found is None or found.campaign_id != campaign_id:
        return None
    current, editable = _is_current(found, snapshot), snapshot.state.editable
    absent = missing(items)
    versions, operations, quote = await together(
        conn,
        load_versions(conn, business_id,
                      [item.current_version_id for item in items if item.current_version_id]),
        latest_operations(conn, business_id, [item.id for item in items]),
        _retry_quote(conn, business_id, absent,
                     offered=current and editable and found.status is not SetStatus.RUNNING),
    )
    return SetDetail(found, items, versions, current, editable, absent, quote, operations, marks)


class PostgresGenerationStore:
    def __init__(self, pool: AsyncConnectionPool,
                 clock: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self._pool = pool
        self._clock = clock

    async def _started(self, conn: AsyncConnection, member: Member, campaign_id: UUID,
                       set_id: UUID) -> SetDetail:
        """The set this transaction just started or started again."""
        detail = await load_detail(conn, member.business_id, campaign_id, set_id)
        assert detail is not None
        return detail

    async def quote(self, member: Member, campaign_id: UUID,
                    target_visuals: int) -> SetQuote | None:
        async with tenant_read(self._pool, member) as conn:
            snapshot, quote = await together(
                conn, load_snapshot(conn, member.business_id, campaign_id),
                quote_set(conn, member.business_id, target_visuals))
        return quote if snapshot is not None else None

    async def request(self, member: Member, campaign_id: UUID, wanted: SetRequest,
                      expected_revision: int, gate: SetGate) -> tuple[SetDetail, UUID]:
        business_id = member.business_id
        async with tenant_transaction(self._pool, member) as conn:
            snapshot = await load_snapshot(conn, business_id, campaign_id, lock=True)
            if snapshot is None:
                raise GenerationRefused("not_found")
            state = snapshot.state
            fingerprint = check_can_generate(state)
            if snapshot.revision != expected_revision:
                raise GenerationRefused("stale_revision")
            if await running_operations(conn, business_id, campaign_id):
                raise GenerationRefused("item_in_progress")
            assert state.plan_version_id is not None
            cursor = await conn.execute(
                "select v.snapshot from adaura.campaigns c join adaura.brand_versions v"
                "   on v.business_id = c.business_id and v.id = c.brand_version_id"
                " where c.business_id = %s and c.id = %s",
                (business_id, campaign_id),
            )
            row = await cursor.fetchone()
            brand: dict[str, Any] = dict(row[0]) if row and row[0] else {}
            quote = await admit_set(conn, business_id, wanted.target_visuals, gate,
                                    self._clock())
            set_id = uuid4()
            job_id = await enqueue_job(
                conn, business_id=business_id, kind=SET_KIND, subject_id=set_id,
                pool=QueuePool.INTERACTIVE, task_name=SET_TASK,
                description="Generate ad visuals and copy", created_by=member.user_id,
                payload={"set_id": str(set_id)}, policy=SET_POLICY,
            )
            slots = list(range(1, wanted.target_visuals + 1))
            await hold_set(conn, job_id, slots, quote, member.user_id)
            await conn.execute(
                "insert into adaura.generation_sets (id, business_id, campaign_id,"
                " plan_version_id, fitting_id, brand_version, input_fingerprint,"
                " target_visuals, tones, language, scene, job_id)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (set_id, business_id, campaign_id, state.plan_version_id, state.fitting_id,
                 state.brand_version, fingerprint, wanted.target_visuals, list(wanted.tones),
                 str(brand.get("copy_language") or "english"), wanted.scene, job_id),
            )
            chosen = treatments(wanted.target_visuals, brand.get("visual_treatment"))
            for slot, treatment in zip(slots, chosen, strict=True):
                await conn.execute(
                    "insert into adaura.creative_items (business_id, set_id, kind, slot,"
                    " treatment) values (%s, %s, 'visual', %s, %s)",
                    (business_id, set_id, slot, treatment.value),
                )
            for slot in range(1, COPY_VARIANTS + 1):
                await conn.execute(
                    "insert into adaura.creative_items (business_id, set_id, kind, slot)"
                    " values (%s, %s, 'copy', %s)",
                    (business_id, set_id, slot),
                )
            await _set_stage(conn, business_id, campaign_id, STAGE_GENERATING)
            await audit(conn, member, "generation.requested", campaign_id,
                        {"set_id": str(set_id), "job_id": str(job_id),
                         "target_visuals": wanted.target_visuals, "credits": quote.credits,
                         "quote_token": quote.token})
            return await self._started(conn, member, campaign_id, set_id), job_id

    async def recent(self, member: Member, campaign_id: UUID) -> list[SetSummary] | None:
        async with tenant_read(self._pool, member) as conn:
            snapshot, sets, ready = await together(
                conn, load_snapshot(conn, member.business_id, campaign_id),
                _recent_sets(conn, member.business_id, campaign_id),
                _ready_counts(conn, member.business_id, campaign_id))
        if snapshot is None:
            return None
        return [SetSummary(found, ready.get((found.id, "visual"), 0),
                           ready.get((found.id, "copy"), 0), _is_current(found, snapshot))
                for found in sets]

    async def get(self, member: Member, campaign_id: UUID,
                  set_id: UUID) -> SetDetail | None:
        async with tenant_read(self._pool, member) as conn:
            return await load_detail(conn, member.business_id, campaign_id, set_id)

    async def retry_missing(self, member: Member, campaign_id: UUID, set_id: UUID,
                            expected_revision: int, gate: SetGate) -> tuple[SetDetail, UUID]:
        business_id = member.business_id
        async with tenant_transaction(self._pool, member) as conn:
            snapshot, found = await open_set(conn, member, campaign_id, set_id)
            if found.revision != expected_revision:
                raise GenerationRefused("stale_revision")
            if await running_operations(conn, business_id, campaign_id):
                raise GenerationRefused("item_in_progress")
            absent = missing(await load_items(conn, business_id, set_id))
            if absent.nothing:
                raise GenerationRefused("nothing_missing")
            slots = [item.slot for item in absent.visuals]
            quote = await admit_set(conn, business_id, len(slots), gate, self._clock(),
                                    copy=bool(absent.copy), new=False)
            job_id = await enqueue_job(
                conn, business_id=business_id, kind=SET_KIND, subject_id=set_id,
                pool=QueuePool.INTERACTIVE, task_name=SET_TASK,
                description="Generate the missing visuals and copy",
                created_by=member.user_id, payload={"set_id": str(set_id)}, policy=SET_POLICY,
            )
            await hold_set(conn, job_id, slots, quote, member.user_id, copy=bool(absent.copy))
            await conn.execute(
                "update adaura.creative_items set status = 'pending'"
                " where business_id = %s and id = any(%s)",
                (business_id, [item.id for item in (*absent.visuals, *absent.copy)]),
            )
            await conn.execute(
                "update adaura.generation_sets set status = 'running', job_id = %s"
                " where business_id = %s and id = %s",
                (job_id, business_id, set_id),
            )
            await _set_stage(conn, business_id, campaign_id, STAGE_GENERATING)
            await audit(conn, member, "generation.retry_requested", campaign_id,
                        {"set_id": str(set_id), "job_id": str(job_id), "visual_slots": slots,
                         "copy": bool(absent.copy), "credits": quote.credits,
                         "quote_token": quote.token})
            return await self._started(conn, member, campaign_id, set_id), job_id


# Worker side: inside business_transaction, with no acting user. --------------------------------

@dataclass(frozen=True)
class SetWork:
    """Everything a set's branches are made from, read once per attempt."""

    set: GenerationSet
    objective: Objective
    product_name: str
    product_description: str | None
    brief: Brief
    brand: dict[str, Any]
    references: tuple[str, ...]
    # The picture the visuals are made from: the accepted fitting, or the main product image.
    main_asset: UUID
    reference_assets: tuple[UUID, ...]

    @property
    def on_model(self) -> bool:
        return self.set.fitting_id is not None

    @property
    def product_asset(self) -> UUID:
        """The main photo of the real product."""
        return self.reference_assets[0] if self.on_model else self.main_asset


async def load_work(conn: AsyncConnection, business_id: UUID,
                    found: GenerationSet) -> SetWork | None:
    """None when something the set was made from is gone."""
    cursor = await conn.execute(
        "select c.objective::text, c.product_name, c.product_description, v.snapshot, p.brief"
        " from adaura.campaigns c"
        " join adaura.brand_versions v"
        "   on v.business_id = c.business_id and v.id = c.brand_version_id"
        " join adaura.plan_versions p on p.business_id = c.business_id and p.id = %s"
        " where c.business_id = %s and c.id = %s",
        (found.plan_version_id, business_id, found.campaign_id),
    )
    row = await cursor.fetchone()
    if row is None:
        return None
    cursor = await conn.execute(
        "select asset_id, is_primary from adaura.campaign_creative_input_images"
        " where business_id = %s and campaign_id = %s order by position",
        (business_id, found.campaign_id),
    )
    images = await cursor.fetchall()
    primary = next((image[0] for image in images if image[1]), None)
    if primary is None:
        return None
    others = tuple(image[0] for image in images if not image[1])
    main = primary
    if found.fitting_id is not None:
        cursor = await conn.execute(
            "select result_asset_id from adaura.campaign_fittings"
            " where business_id = %s and id = %s",
            (business_id, found.fitting_id),
        )
        fitting = await cursor.fetchone()
        if fitting is None or fitting[0] is None:
            return None
        # The model wears the garment in the fitting; the product photos show its details, the
        # main one first, because a model that takes few pictures leaves out the last.
        main, others = fitting[0], (primary, *others)
    cursor = await conn.execute(
        "select d.body_text from adaura.reference_sites s"
        " join lateral (select body_text from adaura.reference_documents d"
        "   where d.business_id = s.business_id and d.reference_site_id = s.id"
        "   order by d.captured_at desc limit 1) d on true"
        " where s.business_id = %s and s.removed_at is null and s.status = 'ready'"
        " order by s.position",
        (business_id,),
    )
    references = tuple(str(r[0]) for r in await cursor.fetchall() if r[0])
    return SetWork(found, Objective(row[0]), row[1], row[2], from_document(row[4]),
                   dict(row[3] or {}), references, main, others)


async def set_for_job(conn: AsyncConnection, business_id: UUID, job_id: UUID,
                      set_id: UUID) -> GenerationSet | None:
    """The set, when ``job_id`` is the job it is running under now."""
    found = await load_set(conn, business_id, set_id)
    return found if found is not None and found.job_id == job_id else None


async def delivered_hashes(conn: AsyncConnection, business_id: UUID, set_id: UUID,
                           lock: bool = False) -> list[str]:
    """The pictures a model already delivered for the set. ``lock`` takes the set's row first,
    so two slots finishing together are compared one after the other."""
    if lock:
        await conn.execute(
            "select 1 from adaura.generation_sets where business_id = %s and id = %s"
            " for update", (business_id, set_id))
    cursor = await conn.execute(
        "select v.phash from adaura.creative_versions v"
        " join adaura.creative_items i on i.business_id = v.business_id and i.id = v.item_id"
        " where v.business_id = %s and i.set_id = %s and i.kind = 'visual'"
        " and v.origin = any(%s) and v.phash is not null",
        (business_id, set_id, list(MODEL_ORIGINS)),
    )
    return [row[0] for row in await cursor.fetchall()]


async def count_attempt(conn: AsyncConnection, item_id: UUID) -> int | None:
    """Count one model call against a pending slot. None when the slot is no longer pending."""
    cursor = await conn.execute(
        "update adaura.creative_items set attempts = attempts + 1"
        " where id = %s and status = 'pending' returning attempts",
        (item_id,),
    )
    row = await cursor.fetchone()
    return int(row[0]) if row else None


async def insert_version(
    conn: AsyncConnection, business_id: UUID, item_id: UUID, *, origin: str,
    operation_key: str, job_id: UUID, model: str | None, prompt_version: str | None,
    asset_id: UUID | None = None, phash: str | None = None, width: int | None = None,
    height: int | None = None, aspect: str | None = None, copy: dict[str, Any] | None = None,
    overlays: Sequence[Overlay] = (), parent_version_id: UUID | None = None,
    crop: Crop | None = None,
) -> UUID | None:
    """Store what a job made for a slot, once per key. None when the key already has its
    version: the caller then reuses that one."""
    cursor = await conn.execute(
        "insert into adaura.creative_versions (business_id, item_id, origin,"
        " parent_version_id, asset_id, phash, width, height, aspect, copy, overlays, model,"
        " prompt_version, operation_key, job_id, crop)"
        " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
        " on conflict (business_id, operation_key) do nothing returning id",
        (business_id, item_id, origin, parent_version_id, asset_id, phash, width, height,
         aspect, Jsonb(copy) if copy is not None else None,
         Jsonb([overlay.to_payload() for overlay in overlays]),
         model[:100] if model else None, prompt_version[:50] if prompt_version else None,
         operation_key, job_id, Jsonb(crop.to_payload()) if crop is not None else None),
    )
    row = await cursor.fetchone()
    return row[0] if row else None


async def insert_check(conn: AsyncConnection, business_id: UUID, version_id: UUID,
                       outcome: str, findings: Sequence[Finding]) -> None:
    await conn.execute(
        "insert into adaura.format_checks (business_id, version_id, profile, outcome, findings)"
        " values (%s, %s, %s, %s, %s) on conflict (business_id, version_id, profile) do nothing",
        (business_id, version_id, PROFILE, outcome,
         Jsonb([finding.to_payload() for finding in findings])),
    )


async def mark_ready(conn: AsyncConnection, item_id: UUID, version_id: UUID) -> bool:
    cursor = await conn.execute(
        "update adaura.creative_items set status = 'ready', current_version_id = %s"
        " where id = %s and status = 'pending' returning id",
        (version_id, item_id),
    )
    return await cursor.fetchone() is not None


async def show_version(conn: AsyncConnection, item_id: UUID, version_id: UUID,
                       shown: UUID) -> bool:
    """Make ``version_id`` the one a ready slot shows, if it still shows ``shown``."""
    cursor = await conn.execute(
        "update adaura.creative_items set current_version_id = %s"
        " where id = %s and status = 'ready' and current_version_id = %s returning id",
        (version_id, item_id, shown),
    )
    return await cursor.fetchone() is not None


async def mark_undelivered(conn: AsyncConnection, item_id: UUID, status: ItemStatus,
                           code: str) -> bool:
    cursor = await conn.execute(
        "update adaura.creative_items set status = %s, failure_code = %s"
        " where id = %s and status = 'pending' returning id",
        (status.value, code, item_id),
    )
    return await cursor.fetchone() is not None


async def close_set(conn: AsyncConnection, business_id: UUID, found: GenerationSet,
                    status: SetStatus, failure_code: str | None = None) -> bool:
    """End a running set. False when it is no longer running under the same job."""
    cursor = await conn.execute(
        "update adaura.generation_sets set status = %s, failure_code = %s"
        " where business_id = %s and id = %s and status = 'running' and job_id = %s"
        " returning id",
        (status.value, failure_code if status is SetStatus.FAILED else None,
         business_id, found.id, found.job_id),
    )
    return await cursor.fetchone() is not None


async def set_stage_after(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                          stage: str) -> bool:
    """Move a campaign out of ``generating``; any other stage is left as it is."""
    return await _set_stage(conn, business_id, campaign_id, stage, only_from=STAGE_GENERATING)


@dataclass(frozen=True)
class WorkflowRun:
    id: UUID
    thread_id: str


async def workflow_run(conn: AsyncConnection, business_id: UUID, set_id: UUID) -> WorkflowRun:
    """The thread of the set's job. Every attempt of one job continues the same thread, so a
    branch that finished is not run again. A later job ("retry missing") finds the earlier
    run ended and starts a new thread. Locks the set so two deliveries cannot create two."""
    await conn.execute(
        "select 1 from adaura.generation_sets where business_id = %s and id = %s for update",
        (business_id, set_id))
    cursor = await conn.execute(
        "select id, thread_id, status::text from adaura.workflow_runs"
        " where subject_type = 'generation_set' and subject_id = %s and graph_name = %s"
        " order by created_at desc, id desc limit 1",
        (set_id, GRAPH_NAME),
    )
    row = await cursor.fetchone()
    if row is None or row[2] != "running":
        cursor = await conn.execute(
            "insert into adaura.workflow_runs (business_id, graph_name, graph_version,"
            " subject_type, subject_id) values (%s, %s, %s, 'generation_set', %s)"
            " returning id, thread_id",
            (business_id, GRAPH_NAME, GRAPH_VERSION, set_id),
        )
        row = await cursor.fetchone()
        assert row is not None
    return WorkflowRun(row[0], row[1])


@dataclass(frozen=True)
class Closed:
    status: SetStatus
    visuals: int
    texts: int
    failure_code: str | None


async def close_generation(conn: AsyncConnection, business_id: UUID, set_id: UUID,
                           job_id: UUID, code: str) -> Closed | None:
    """Close a running set from what it delivered. The campaign row is locked first, as every
    change to the inputs does, so either that change sees the closed set or this sees the
    change. Slots still pending end as failed with ``code``, every hold of the job still held
    is released, and the campaign leaves ``generating``. None when the set is not running
    under ``job_id``: then only the job's leftover holds are released."""
    found = await load_set(conn, business_id, set_id)
    snapshot = (await load_snapshot(conn, business_id, found.campaign_id, lock=True)
                if found is not None else None)
    found = await load_set(conn, business_id, set_id, lock=True)
    if found is None or found.status is not SetStatus.RUNNING or found.job_id != job_id:
        for hold in await held_for_job(conn, job_id):
            await settle_credits(conn, hold.id, 0)
        return None
    for item in await load_items(conn, business_id, set_id):
        if item.status is ItemStatus.PENDING:
            await mark_undelivered(conn, item.id, ItemStatus.FAILED, code)
    items = await load_items(conn, business_id, set_id)
    visuals = ready_count(items, ItemKind.VISUAL)
    texts = ready_count(items, ItemKind.COPY)
    stale = (snapshot is None or not snapshot.state.editable
             or snapshot.state.fingerprint != found.input_fingerprint)
    result = outcome(visuals, texts, stale=stale)
    reasons = [item.failure_code for item in items
               if item.kind is ItemKind.VISUAL and item.failure_code]
    failure_code = (reasons[0] if reasons else code) if result.status is SetStatus.FAILED \
        else None
    await close_set(conn, business_id, found, result.status, failure_code)
    for hold in await held_for_job(conn, job_id):
        # The copy unit is charged only by the branch that reaches two variants.
        await settle_credits(conn, hold.id, 0)
    reviewable = snapshot is not None and await reviewable_exists(
        conn, business_id, found.campaign_id, snapshot.state.fingerprint)
    # Approved content stays approved while another set is made (D42): the stage returns to
    # where the standing G2 put it.
    approved = await content_approved(conn, business_id, found.campaign_id)
    await set_stage_after(conn, business_id, found.campaign_id,
                          stage_after(approved, reviewable))
    return Closed(result.status, visuals, texts, failure_code)


async def close_orphaned_set(pool: AsyncConnectionPool, business_id: UUID,
                             set_id: UUID) -> bool:
    """A set still running although its job failed for good: close it from what was delivered
    and release what is still held. Delivered slots stay charged."""
    async with business_transaction(pool, business_id) as conn:
        found = await load_set(conn, business_id, set_id)
        if found is None or found.status is not SetStatus.RUNNING:
            return False
        cursor = await conn.execute(
            "select status::text from adaura.jobs where business_id = %s and id = %s",
            (business_id, found.job_id))
        job = await cursor.fetchone()
        if job is None or job[0] != "failed":
            return False  # a job that is queued, running or retrying is never touched
        return await close_generation(conn, business_id, set_id, found.job_id,
                                      "attempts_exhausted") is not None


async def purge_history(pool: AsyncConnectionPool, limit: int = 500) -> dict[str, int]:
    """Retention (D39): delete the checkpoints of runs that ended over 30 days ago and progress
    events older than 30 days. A run waiting at a gate is never touched. Returns the counts."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute("select adaura.purge_ended_threads(%s)", (limit,))
        threads = await cursor.fetchone()
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute("select adaura.purge_progress_events(%s)", (limit * 10,))
        events = await cursor.fetchone()
    return {"threads": int(threads[0]) if threads else 0,
            "events": int(events[0]) if events else 0}
