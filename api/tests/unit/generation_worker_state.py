"""In-memory state for the creative worker tests: the database replaced by dictionaries,
storage by a dictionary, and an image model whose answer is chosen per slot and attempt.

``install`` puts one set of fakes into every creative worker module, so the set worker and the
studio worker (``studio_worker_state``) are tested against the same state."""

import asyncio
import contextlib
import io
from collections.abc import AsyncIterator, Callable
from dataclasses import replace
from datetime import timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from langgraph.checkpoint.memory import InMemorySaver
from PIL import Image
from test_asset_worker import FakeStorage

from adaura.adapters import generations as store
from adaura.adapters import studio as studio_store
from adaura.adapters.ai.copy import FixtureCopyWriter
from adaura.adapters.ai.image import (
    PROMPT_VERSIONS,
    GeneratedImage,
    ImageRequest,
    ImageResult,
    draw_fixture,
)
from adaura.adapters.ai_usage import UsageRecord
from adaura.adapters.assets import StoredFiles
from adaura.adapters.content_state import Snapshot
from adaura.adapters.credits import Reservation
from adaura.adapters.generations import (
    MODEL_ORIGINS,
    GenerationSet,
    SetWork,
    Version,
    WorkflowRun,
)
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.jobs import Claim
from adaura.domain.billing.entitlements import Entitlement, EntitlementSource, WriteMode
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.campaigns.jobs import JobStatus
from adaura.domain.creative.assets import ContentType, Rendition, object_key
from adaura.domain.creative.generation import (
    STAGE_GENERATING,
    CampaignState,
    Item,
    ItemKind,
    ItemStatus,
    SetStatus,
    Treatment,
    seed_of,
    treatments,
    visual_key,
)
from adaura.workers import backups, runtime, studio_makers
from adaura.workers import creative_calls as calls
from adaura.workers import generation as worker
from adaura.workers import review as review_worker
from adaura.workers import studio as studio_worker
from adaura.workers.backups import Lineup
from tests.unit.creative_fakes import CAPS, NOW

BUSINESS, CAMPAIGN, PRODUCT = uuid4(), uuid4(), uuid4()
# Every module that reads or writes creative state. A fake is put into each one that uses it.
MODULES = (worker, store, calls, backups, studio_worker, studio_makers, studio_store,
           review_worker)
PRODUCT_KEY = object_key(BUSINESS, PRODUCT, Rendition.CLEAN, ContentType.PNG)


def encode(image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def product_photo() -> bytes:
    image = Image.new("RGB", (1600, 2000), "maroon")
    image.paste("gold", (300, 200, 1300, 900))
    return encode(image)


class SlotModel:
    """An image model whose answer is chosen per slot and attempt, whatever order the slots
    run in. Without a plan for a call it draws the fixture picture."""

    provider, model = "fixture", "fixture-image-v1"

    def __init__(self, state: "State") -> None:
        self.state = state
        self.plan: dict[tuple[int, int], Any] = {}
        self.calls: list[tuple[int, int]] = []
        self.requests: dict[tuple[int, int], ImageRequest] = {}
        self.delay = 0.0

    def _which(self, request: ImageRequest) -> tuple[int, int]:
        for job in self.state.jobs:
            for slot in range(1, 6):
                for attempt in (1, 2):
                    if seed_of(job, slot, attempt) == request.seed:
                        return slot, attempt
        raise AssertionError("a seed no job, slot and attempt explains")

    async def generate(self, request: ImageRequest) -> ImageResult:
        assert self.state.open_transactions == 0, "a model call inside a transaction"
        which = self._which(request)
        self.calls.append(which)
        self.requests[which] = request
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.state.after_call is not None:
            self.state.after_call(len(self.calls))
        step = self.plan.get(which, "ok")
        if isinstance(step, Exception):
            raise step
        if step == 0:
            pictures: list[bytes] = []
        elif isinstance(step, bytes):
            pictures = [step]
        elif isinstance(step, list):
            pictures = step
        else:
            pictures = [draw_fixture(request)]
        return ImageResult(tuple(GeneratedImage(p, "image/png") for p in pictures),
                           self.model, PROMPT_VERSIONS[request.purpose], 100, 1290)


class Cursor:
    def __init__(self, row: tuple[Any, ...] | None) -> None:
        self._row = row

    async def fetchone(self) -> tuple[Any, ...] | None:
        return self._row


class State:
    def __init__(self, target: int = 4) -> None:
        self.job_id = uuid4()
        self.jobs = [self.job_id]
        self.campaign = CampaignState(
            editable=True, stage=STAGE_GENERATING, mode="product_only",
            plan_version_id=uuid4(), images=(PRODUCT,), primary_image=PRODUCT,
            fitting_id=None, brand_version=1)
        fingerprint = self.campaign.fingerprint
        assert fingerprint is not None and self.campaign.plan_version_id is not None
        self.set: GenerationSet | None = GenerationSet(
            id=uuid4(), campaign_id=CAMPAIGN, plan_version_id=self.campaign.plan_version_id,
            fitting_id=None, brand_version=1, input_fingerprint=fingerprint,
            target_visuals=target, tones=("warm", "bold"), language="english",
            scene="A rooftop at dusk", status=SetStatus.RUNNING, failure_code=None,
            job_id=self.job_id, requested_by=uuid4(), revision=1, created_at=NOW,
            updated_at=NOW)
        self.items: dict[UUID, Item] = {}
        for slot, treatment in enumerate(treatments(target, None), start=1):
            self._add(ItemKind.VISUAL, slot, treatment)
        for slot in (1, 2, 3):
            self._add(ItemKind.COPY, slot, None)
        self.versions: dict[UUID, Version] = {}
        self.checks: dict[UUID, tuple[str, tuple[Any, ...]]] = {}
        self.holds: dict[str, Reservation] = {}
        self.hold(self.job_id, range(1, target + 1))
        self.charges: dict[str, int] = {}
        self.brand: dict[str, Any] = {"brand_name": "Zara Studio", "fashion_category": "Pret",
                                      "brand_voice": "Calm", "accent_color": "#B5179E"}
        self.occasion: Any = None  # what the plan is for, by name
        self.references: tuple[str, ...] = ()
        self.files: dict[UUID, StoredFiles] = {
            PRODUCT: StoredFiles(PRODUCT, ContentType.PNG, PRODUCT_KEY, None, None, False)}
        self.assets: dict[UUID, dict[str, Any]] = {}
        self.writable = True
        self.spend = Spend(0, 0, 0)
        self.usage: list[UsageRecord] = []
        self.progress: list[tuple[str, str | None]] = []
        self.runs: dict[UUID, str] = {}
        self.run_status: dict[UUID, str] = {}
        self.locks: list[str] = []
        # A G2 approval stands over the campaign's selection; ``selected`` are the items it
        # names, so showing a new version of one withdraws it, as the database does.
        self.approved = False
        self.selected: set[UUID] = set()
        # What was asked to be reviewed: ("set", set id) or ("item", item id).
        self.review_requests: list[tuple[str, UUID]] = []
        self.orphan_job_status = "failed"
        self.after_call: Callable[[int], None] | None = None
        # The job.
        self.attempt = 1
        self.claimable = True
        self.job: JobStatus | None = None
        self.code: str | None = None
        self.message: str | None = None
        self.retries: list[str] = []
        self.open_transactions = 0
        self.storage = FakeStorage()
        self.storage.files[PRODUCT_KEY] = product_photo()
        self.image_model = SlotModel(self)
        self.copy_writer: Any = FixtureCopyWriter()
        self.copy_backups: tuple[Any, ...] = ()
        self.saver = InMemorySaver()

    def _add(self, kind: ItemKind, slot: int, treatment: Treatment | None) -> None:
        item = Item(uuid4(), kind, slot, treatment, ItemStatus.PENDING, 0, None, None)
        self.items[item.id] = item

    def hold(self, job_id: UUID, slots: Any, status: str = "held") -> None:
        for slot in slots:
            key = visual_key(job_id, slot)
            self.holds[key] = Reservation(uuid4(), key, 2, 2, 0, status)

    def item(self, kind: ItemKind, slot: int) -> Item:
        return next(i for i in self.items.values() if i.kind is kind and i.slot == slot)

    def visuals(self) -> list[Item]:
        return sorted((i for i in self.items.values() if i.kind is ItemKind.VISUAL),
                      key=lambda i: i.slot)

    def texts(self) -> list[Item]:
        return sorted((i for i in self.items.values() if i.kind is ItemKind.COPY),
                      key=lambda i: i.slot)

    def statuses(self, kind: ItemKind = ItemKind.VISUAL) -> list[str]:
        items = self.visuals() if kind is ItemKind.VISUAL else self.texts()
        return [i.status.value for i in items]

    def shown(self, item: Item) -> Version:
        assert item.current_version_id is not None
        return self.versions[item.current_version_id]

    @property
    def charged(self) -> int:
        return sum(self.charges.values())

    @property
    def still_held(self) -> list[str]:
        return [key for key, hold in self.holds.items() if hold.status == "held"]

    def again(self, attempt: int) -> None:
        """The message is delivered again as a later attempt."""
        self.attempt, self.claimable = attempt, True

    def retry_missing(self) -> UUID:
        """What the API does for "retry missing": a new job, new holds, slots pending again."""
        assert self.set is not None
        job_id = uuid4()
        self.jobs.append(job_id)
        redo = [i for i in self.items.values()
                if i.status in (ItemStatus.FAILED, ItemStatus.BLOCKED)]
        for item in redo:
            self.items[item.id] = replace(item, status=ItemStatus.PENDING, attempts=0,
                                          failure_code=None)
        self.hold(job_id, [i.slot for i in redo if i.kind is ItemKind.VISUAL])
        self.set = replace(self.set, status=SetStatus.RUNNING, job_id=job_id)
        self.campaign = replace(self.campaign, stage=STAGE_GENERATING)
        self.job_id, self.job, self.code, self.message = job_id, None, None, None
        self.again(1)
        return job_id

    async def record(self, business_id: UUID, record: UsageRecord) -> None:
        assert business_id == BUSINESS and self.open_transactions == 0
        self.usage.append(record)


class Conn:
    """The statements the worker writes itself: giving an attempt back and reading an
    orphaned set's job."""

    def __init__(self, state: State) -> None:
        self.state = state

    async def execute(self, query: str, params: Any = None) -> Cursor:
        s = self.state
        if "attempts = attempts - 1" in query:
            item = s.items[params[0]]
            if item.status is ItemStatus.PENDING and item.attempts > 0:
                s.items[item.id] = replace(item, attempts=item.attempts - 1)
            return Cursor(None)
        if "from adaura.jobs" in query:
            return Cursor((s.orphan_job_status,))
        raise AssertionError(f"unexpected SQL: {query[:60]}")


def install(s: State, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: C901, PLR0915
    @contextlib.asynccontextmanager
    async def transaction(pool: Any, business_id: UUID) -> AsyncIterator[object]:
        assert business_id == BUSINESS
        s.open_transactions += 1
        try:
            yield Conn(s)
        finally:
            s.open_transactions -= 1

    async def start_job(conn: Any, job_id: UUID, name: str, lease: timedelta) -> Claim | None:
        if not s.claimable:
            return None
        s.claimable = False
        return Claim(job_id, uuid4(), s.attempt, 3, name, "op")

    async def finish_job(conn: Any, job_id: UUID, status: JobStatus, message: str | None,
                         *, token: UUID | None = None, error_code: str | None = None) -> bool:
        if s.job is not None:
            return False
        s.job, s.code, s.message = status, error_code, message
        return True

    async def schedule_retry(conn: Any, claim: Claim, delay: timedelta, code: str,
                             message: str) -> bool:
        s.retries.append(code)
        return True

    async def nothing(*args: Any, **kwargs: Any) -> bool:
        return True

    async def load_set(conn: Any, business_id: UUID, set_id: UUID,
                       lock: bool = False) -> GenerationSet | None:
        if lock:
            s.locks.append("set")
        return s.set if s.set is not None and s.set.id == set_id else None

    async def set_for_job(conn: Any, business_id: UUID, job_id: UUID,
                          set_id: UUID) -> GenerationSet | None:
        found = await load_set(conn, business_id, set_id)
        return found if found is not None and found.job_id == job_id else None

    async def load_items(conn: Any, business_id: UUID, set_id: UUID) -> tuple[Item, ...]:
        return tuple(sorted(s.items.values(), key=lambda i: (i.kind.value, i.slot)))

    async def load_item(conn: Any, business_id: UUID, item_id: UUID,
                        lock: bool = False) -> tuple[Item, UUID] | None:
        if lock:
            s.locks.append("item")
        item = s.items.get(item_id)
        return (item, s.set.id) if item is not None and s.set is not None else None

    async def load_snapshot(conn: Any, business_id: UUID, campaign_id: UUID,
                            lock: bool = False) -> Snapshot | None:
        assert campaign_id == CAMPAIGN
        if lock:
            s.locks.append("campaign")
        return Snapshot(s.campaign, 3, "sales")

    async def load_work(conn: Any, business_id: UUID, found: GenerationSet) -> SetWork | None:
        brief = SimpleNamespace(audience="women who dress for summer", tone="warm",
                                key_message="Light and hand finished.",
                                rationale="Summer is when lawn sells.",
                                hashtags=("#SummerLawn",), occasion=s.occasion)
        return SetWork(found, Objective.SALES, "Lawn suit", "Three piece, embroidered.",
                       brief, dict(s.brand), s.references, PRODUCT, ())  # type: ignore[arg-type]

    async def load_version(conn: Any, business_id: UUID, version_id: UUID) -> Version | None:
        return s.versions.get(version_id)

    async def version_by_key(conn: Any, business_id: UUID, key: str) -> Version | None:
        return next((v for v in s.versions.values() if v.operation_key == key), None)

    async def delivered_hashes(conn: Any, business_id: UUID, set_id: UUID,
                               lock: bool = False) -> list[str]:
        if lock:
            s.locks.append("set")
        return [v.phash for v in s.versions.values() if v.phash and v.origin in MODEL_ORIGINS]

    async def count_attempt(conn: Any, item_id: UUID) -> int | None:
        item = s.items[item_id]
        if item.status is not ItemStatus.PENDING:
            return None
        s.items[item_id] = replace(item, attempts=item.attempts + 1)
        return item.attempts + 1

    async def insert_version(conn: Any, business_id: UUID, item_id: UUID, *, origin: str,
                             operation_key: str, job_id: UUID, **fields: Any) -> UUID | None:
        if await version_by_key(conn, business_id, operation_key) is not None:
            return None
        number = 1 + sum(1 for v in s.versions.values() if v.item_id == item_id)
        values: dict[str, Any] = {
            "asset_id": None, "phash": None, "width": None, "height": None, "aspect": None,
            "copy": None, "overlays": (), "parent_version_id": None, "crop": None, **fields}
        values["overlays"] = tuple(values["overlays"])
        version = Version(id=uuid4(), item_id=item_id, number=number, origin=origin,
                          operation_key=operation_key, job_id=job_id, created_at=NOW,
                          check_outcome=None, check_findings=(), **values)
        s.versions[version.id] = version
        return version.id

    async def insert_check(conn: Any, business_id: UUID, version_id: UUID, outcome: str,
                           findings: Any) -> None:
        s.checks[version_id] = (outcome, tuple(findings))

    async def mark_ready(conn: Any, item_id: UUID, version_id: UUID) -> bool:
        item = s.items[item_id]
        if item.status is not ItemStatus.PENDING:
            return False
        s.items[item_id] = replace(item, status=ItemStatus.READY,
                                   current_version_id=version_id)
        return True

    async def show_version(conn: Any, item_id: UUID, version_id: UUID, shown: UUID) -> bool:
        item = s.items[item_id]
        if item.status is not ItemStatus.READY or item.current_version_id != shown:
            return False
        s.items[item_id] = replace(item, current_version_id=version_id)
        if item_id in s.selected:
            s.approved = False  # the database withdraws G2 when a selected item changes
        return True

    async def mark_undelivered(conn: Any, item_id: UUID, status: ItemStatus,
                               code: str) -> bool:
        item = s.items[item_id]
        if item.status is not ItemStatus.PENDING:
            return False
        s.items[item_id] = replace(item, status=status, failure_code=code)
        return True

    async def close_set(conn: Any, business_id: UUID, found: GenerationSet, status: SetStatus,
                        failure_code: str | None = None) -> bool:
        if (s.set is None or s.set.status is not SetStatus.RUNNING
                or s.set.job_id != found.job_id):
            return False
        s.set = replace(s.set, status=status,
                        failure_code=failure_code if status is SetStatus.FAILED else None)
        return True

    async def set_stage_after(conn: Any, business_id: UUID, campaign_id: UUID,
                              stage: str) -> bool:
        if s.campaign.stage != STAGE_GENERATING:
            return False
        s.campaign = replace(s.campaign, stage=stage)
        return True

    async def content_approved(conn: Any, business_id: UUID, campaign_id: UUID) -> bool:
        return s.approved

    async def queue_missing_reviews(conn: Any, business_id: UUID, campaign_id: UUID, *,
                                    set_id: UUID | None = None,
                                    item_ids: Any = None, created_by: Any = None) -> list[Any]:
        assert "campaign" in s.locks, "a review is queued under the campaign lock"
        if set_id is not None:
            s.review_requests.append(("set", set_id))
        s.review_requests.extend(("item", item_id) for item_id in item_ids or ())
        return []

    async def reviewable_exists(conn: Any, business_id: UUID, campaign_id: UUID,
                                fingerprint: str | None) -> bool:
        assert s.set is not None
        ready = {kind: sum(1 for i in s.items.values()
                           if i.kind is kind and i.status is ItemStatus.READY)
                 for kind in ItemKind}
        return (s.set.status in (SetStatus.COMPLETE, SetStatus.PARTIAL)
                and s.set.input_fingerprint == fingerprint
                and ready[ItemKind.VISUAL] >= 1 and ready[ItemKind.COPY] >= 1)

    async def workflow_run(conn: Any, business_id: UUID, set_id: UUID) -> WorkflowRun:
        run_id = next((r for r, status in s.run_status.items() if status == "running"), None)
        if run_id is None:
            run_id = uuid4()
            s.run_status[run_id] = "running"
            s.runs[run_id] = f"creative:{uuid4()}"
        return WorkflowRun(run_id, s.runs[run_id])

    async def set_run_status(conn: Any, run_id: UUID, status: str) -> None:
        s.run_status[run_id] = status

    async def find_hold(conn: Any, key: str) -> Reservation | None:
        return s.holds.get(key)

    async def held_for_job(conn: Any, job_id: UUID) -> list[Reservation]:
        return [h for key, h in s.holds.items() if str(job_id) in key and h.status == "held"]

    async def settle_credits(conn: Any, reservation_id: UUID, charge: int) -> None:
        hold = next(h for h in s.holds.values() if h.id == reservation_id)
        assert hold.status == "held", "a hold is settled once"
        assert 0 <= charge <= hold.quoted_credits
        s.holds[hold.operation_key] = replace(hold, status="settled")
        s.charges[hold.operation_key] = charge

    async def record_progress(conn: Any, job_id: UUID, event_type: str, *,
                              outcome: str | None = None, message: str | None = None) -> None:
        s.progress.append((event_type, outcome))

    async def stored_files(conn: Any, asset_id: UUID) -> StoredFiles | None:
        return s.files.get(asset_id)

    async def record_generated(conn: Any, business_id: UUID, asset_id: UUID, job_id: UUID,
                               **facts: Any) -> None:
        s.assets[asset_id] = facts
        s.files[asset_id] = StoredFiles(asset_id, facts["content_type"], facts["clean_key"],
                                        facts["preview_key"], None, False, facts["sha256"])

    async def current_entitlement(conn: Any) -> Entitlement:
        mode = WriteMode.FULL if s.writable else WriteMode.READ_ONLY
        return Entitlement("sandbox_starter", "Starter", 3, 1, mode, EntitlementSource.OVERRIDE)

    async def spend_today(conn: Any) -> Spend:
        return s.spend

    # Storage must never run while a transaction holds a connection.
    def outside(call: Callable[..., Any]) -> Callable[..., Any]:
        async def guarded(*args: Any) -> Any:
            assert s.open_transactions == 0
            return await call(*args)
        return guarded

    for name in ("download", "upload", "delete"):
        setattr(s.storage, name, outside(getattr(s.storage, name)))

    for module in (runtime, *MODULES):
        if hasattr(module, "business_transaction"):
            monkeypatch.setattr(module, "business_transaction", transaction)
    monkeypatch.setattr(runtime, "start_job", start_job)
    monkeypatch.setattr(runtime, "finish_job", finish_job)
    monkeypatch.setattr(runtime, "schedule_retry", schedule_retry)
    monkeypatch.setattr(runtime, "dead_letter_job", nothing)
    monkeypatch.setattr(runtime, "notify_job_outcome", nothing)
    monkeypatch.setattr(runtime, "extend_lease", nothing)
    fakes = {
        "load_set": load_set, "set_for_job": set_for_job, "load_items": load_items,
        "load_item": load_item, "load_snapshot": load_snapshot, "load_work": load_work,
        "load_version": load_version, "version_by_key": version_by_key,
        "delivered_hashes": delivered_hashes, "count_attempt": count_attempt,
        "insert_version": insert_version, "insert_check": insert_check,
        "mark_ready": mark_ready, "show_version": show_version,
        "mark_undelivered": mark_undelivered, "close_set": close_set,
        "set_stage_after": set_stage_after, "reviewable_exists": reviewable_exists,
        "content_approved": content_approved, "queue_missing_reviews": queue_missing_reviews,
        "workflow_run": workflow_run, "set_run_status": set_run_status,
        "find_hold": find_hold, "held_for_job": held_for_job,
        "settle_credits": settle_credits, "record_progress": record_progress,
        "stored_files": stored_files, "record_generated": record_generated,
        "current_entitlement": current_entitlement, "spend_today": spend_today,
    }
    put(monkeypatch, fakes)


def put(monkeypatch: pytest.MonkeyPatch, fakes: dict[str, Any]) -> None:
    """Replace each named function in every creative module that uses it."""
    for name, fake in fakes.items():
        for module in MODULES:
            if hasattr(module, name):
                monkeypatch.setattr(module, name, fake)


def shared(s: State, **options: Any) -> calls.Calls:
    """The calls every creative worker makes, over the state's storage and meter."""
    return calls.Calls(None, s.storage, ImageChecker(2), CAPS, s,  # type: ignore[arg-type]
                       clock=lambda: NOW, **options)


def generation(s: State, **options: Any) -> worker.GenerationRuntime:
    limit = {"call_timeout": options.pop("call_timeout")} if "call_timeout" in options else {}
    return worker.GenerationRuntime(shared(s, **limit), Lineup(s.image_model),
                                    Lineup(s.copy_writer, *s.copy_backups), s.saver, **options)


async def run(s: State, **options: Any) -> str:
    assert s.set is not None
    return await generation(s, **options).generate_set(BUSINESS, s.job_id, s.set.id)
