"""Studio actions on the Supabase Cloud test project as the real runtime roles (P3.4 push 1:
FR-048, FR-049, FR-062 to FR-065, FR-094; D43).

The stores run as ``adaura_api``; the studio worker, its usage rows and the clean-up tick run
as ``adaura_worker`` against real Supabase Storage. The image model, the edit model and the
copy writer are the fixtures, so this is ``cloud`` evidence for our logic and not evidence of
any provider's behavior. Needs the ``item_operations`` migration, the storage settings and
``ADAURA_TEST_OPS_DATABASE_URL``. Every file a test stores is deleted again. Never ``postgres``.

What the two scenarios prove that fakes cannot: the database's own guards for each role, one
running action per item under a real race, the lock order campaign, set, item with a worker and
the API writing at once, one settlement per hold, and a restore that copies a real file.
"""

import asyncio
import hashlib
import io
from collections.abc import Awaitable, Callable
from typing import Any, Self
from uuid import UUID, uuid4

import psycopg
import pytest
from PIL import Image
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.image import (
    FIXTURE_MODEL,
    FixtureImageModel,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    ImageResult,
)
from adaura.adapters.assets import PostgresAssetStore, stored_files
from adaura.adapters.generations import GenerationRefused, PostgresGenerationStore, Version
from adaura.adapters.item_operations import Operation, insert_operation, operation_for_job
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.models import OrphanedGeneration, orphaned_generations
from adaura.adapters.storage import SupabaseStorage
from adaura.adapters.studio import (
    GENERATE_TASK,
    ITEM_POLICY,
    RENDER_TASK,
    PostgresStudioStore,
    Started,
)
from adaura.adapters.tenancy import Member, business_transaction, tenant_transaction
from adaura.domain.campaigns.campaigns import Cursor, Objective
from adaura.domain.campaigns.jobs import FailureClass, JobFailure, JobStatus
from adaura.domain.creative.assets import AssetKind
from adaura.domain.creative.format_rules import Copy, check_copy
from adaura.domain.creative.generation import (
    Item,
    ItemKind,
    SetStatus,
    check_request,
    hamming,
    seed_of,
)
from adaura.domain.creative.studio import WORKS, Action, Crop, Work, operation_key
from adaura.workers.creative import reconcile_reservations
from adaura.workers.runtime import TaskContext, run_durable
from tests.fixtures.tenants import Tenants
from tests.integration.test_generation_cloud import (
    GATE,
    Checkpoints,
    detail,
    holds,
    item_gate,
    revision,
    stage,
    studio_worker,
)
from tests.integration.test_generation_cloud import approved_campaign as approved
from tests.integration.test_models_cloud import (  # noqa: F401 -- urls and tenants are fixtures
    as_member,
    as_worker,
    balance,
    grant,
    member_of,
    ready_upload,
    run,
    tenants,
    urls,
    usage,
)

pytestmark = pytest.mark.integration
VISUAL, TEXT = ItemKind.VISUAL, ItemKind.COPY
DISCOUNT = {"kind": "discount", "percent": 30}


def task_of(started: Started) -> str:
    """The task the API queued: a paid work calls a model, a free one only draws."""
    return GENERATE_TASK if WORKS[started.work].paid else RENDER_TASK


class Counting(FixtureImageModel):
    """Remembers what it was asked for, so a test can tell the two image models apart."""

    def __init__(self) -> None:
        super().__init__()
        self.purposes: list[ImagePurpose] = []

    async def generate(self, request: ImageRequest) -> ImageResult:
        self.purposes.append(request.purpose)
        return await super().generate(request)


class Busy(FixtureImageModel):
    """Rate-limited for one job's item until ``down`` is cleared."""

    def __init__(self, job_id: UUID, slot: int) -> None:
        super().__init__()
        self.seeds = {seed_of(job_id, slot, attempt) for attempt in (1, 2)}
        self.down = True

    async def generate(self, request: ImageRequest) -> ImageResult:
        if self.down and request.seed in self.seeds:
            raise ImageModelError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
        return await super().generate(request)


class DiesAfterUpload:
    """Real storage whose worker stops once, right after a picture and its preview are
    stored and before anything about them is written to the database."""

    def __init__(self, inner: SupabaseStorage) -> None:
        self.inner = inner
        self.armed = True
        self.keys: list[str] = []

    def __getattr__(self, name: str) -> Any:
        return getattr(self.inner, name)

    async def upload(self, key: str, data: bytes, content_type: str) -> None:
        await self.inner.upload(key, data, content_type)
        self.keys.append(key)
        if self.armed and len(self.keys) == 2:
            self.armed = False
            raise RuntimeError("the worker stopped")


class Studio:
    """One delivered set of three visuals and three texts, and the ways a test acts on it."""

    def __init__(self, api: AsyncConnectionPool, wk: AsyncConnectionPool,
                 storage: SupabaseStorage, owner: Member) -> None:
        self.api, self.wk, self.storage, self.owner = api, wk, storage, owner
        self.business = owner.business_id
        self.sets, self.store = PostgresGenerationStore(api), PostgresStudioStore(api)
        self.assets = PostgresAssetStore(api, storage)
        self.worker = studio_worker(wk, storage)
        self.campaign = self.set_id = self.product = uuid4()

    async def deliver(self, url: str, model_for: Callable[[UUID], Any] | None = None,
                      spare: bool = False,
                      wait: Callable[[UUID], Awaitable[None]] | None = None) -> Self:
        """Generate the set. ``model_for`` gives the image model for the set's job (to make
        a slot fail); ``spare`` adds a second product image that a test can take away;
        ``wait`` leaves the job to a real worker process and returns when it has ended."""
        self.campaign = await approved(self.api, self.wk, url, self.owner)
        self.product = await ready_upload(self.assets, self.wk, self.storage, self.owner,
                                          AssetKind.PRODUCT, 60)
        images = [self.product]
        if spare:
            images.append(await ready_upload(self.assets, self.wk, self.storage, self.owner,
                                             AssetKind.PRODUCT, 200))
        await self.assets.save_creative_input(self.owner, self.campaign, images,
                                              self.product, 0)
        requested, job_id = await self.sets.request(
            self.owner, self.campaign, check_request(3, ["warm"], None),
            await revision(self.api, self.owner, self.campaign), GATE)
        self.set_id = requested.set.id
        if wait is not None:
            await wait(job_id)
            return self
        model = model_for(job_id) if model_for else None
        async with Checkpoints(self.wk, url, self.storage, model) as worker:
            assert await worker.generate_set(self.business, job_id, self.set_id) == "succeeded"
        return self

    async def shown(self, kind: ItemKind, slot: int) -> tuple[Item, Version]:
        found = await detail(self.sets, self.owner, self.campaign, self.set_id)
        item = next(i for i in found.items if i.kind is kind and i.slot == slot)
        assert item.current_version_id is not None
        return item, found.versions[item.current_version_id]

    async def start(self, member: Member, item: Item, action: Action, args: dict[str, Any],
                    expected_version: int) -> Started:
        return await self.store.start(member, self.campaign, self.set_id, item.id, action,
                                      args, expected_version, item_gate)

    async def do(self, member: Member, kind: ItemKind, slot: int, action: Action,
                 args: dict[str, Any], worker: Any = None) -> tuple[Started, Version]:
        """Ask for an action on what the item shows now and run its job to the end."""
        item, before = await self.shown(kind, slot)
        started = await self.start(member, item, action, args, before.number)
        assert await (worker or self.worker).run(self.business, started.job_id,
                                                 task_of(started)) == "succeeded"
        _, after = await self.shown(kind, slot)
        assert after.number == before.number + 1 and after.job_id == started.job_id
        return started, after

    async def operation(self, job_id: UUID) -> Operation:
        async with business_transaction(self.wk, self.business) as conn:
            found = await operation_for_job(conn, self.business, job_id)
        assert found is not None
        return found

    async def file(self, asset_id: UUID | None) -> tuple[bytes, str | None]:
        """The stored picture and the sha256 recorded for it."""
        assert asset_id is not None
        async with business_transaction(self.wk, self.business) as conn:
            files = await stored_files(conn, asset_id)
        assert files is not None and files.clean_key is not None
        return await self.storage.download(files.clean_key, 30_000_000), files.sha256

    async def raw_operation(self, member: Member, item: Item, job_id: UUID,
                            base_version_id: UUID) -> str | None:
        """Write an operation row past the store, as the API role. Returns the SQLSTATE."""
        try:
            async with tenant_transaction(self.api, member) as conn:
                await insert_operation(conn, member.business_id, self.campaign, self.set_id,
                                       item.id, job_id, Action.CROP, base_version_id, {})
        except psycopg.errors.Error as error:
            return error.sqlstate
        return None

    async def count(self, table: str, member: Member | None = None) -> int:
        statement = f"select count(*) from adaura.{table}"  # noqa: S608 -- constant names
        if member is not None:
            async with tenant_transaction(self.api, member) as conn:
                row = await (await conn.execute(statement)).fetchone()
        else:
            async with business_transaction(self.wk, self.business) as conn:
                row = await (await conn.execute(statement)).fetchone()
        assert row is not None
        return int(row[0])


def test_every_action_makes_one_checked_version_and_history_keeps_them_all(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor, viewer = [await member_of(api, t, "a", p) for p in ("u1", "u2", "u3")]
        owner_b = await member_of(api, t, "b", "u4")
        business = owner.business_id
        grant(urls[2], business, 14)  # the plan 1, three visuals 6, paid actions 2 + 2 + 1 + 2
        s = await Studio(api, wk, storage, owner).deliver(urls[1])
        sets, studio, campaign, set_id = s.sets, s.store, s.campaign, s.set_id
        assert await balance(wk, business) == 7

        # Regenerate one visual: the credits are held at once, the item is marked as being
        # worked on, and nothing else in the campaign may change the set meanwhile.
        first, v1 = await s.shown(VISUAL, 1)
        second, _ = await s.shown(VISUAL, 2)
        before = await detail(sets, owner, campaign, set_id)
        with pytest.raises(GenerationRefused, match="stale_version"):
            await s.start(editor, first, Action.REGENERATE, {}, 4)
        with pytest.raises(GenerationRefused, match="not_found"):
            await s.start(owner_b, first, Action.REGENERATE, {}, 1)
        with pytest.raises(GenerationRefused, match="not_a_visual"):
            await s.start(editor, (await s.shown(TEXT, 1))[0], Action.INSTRUCT,
                          {"instruction": "Make it brighter"}, 1)
        with pytest.raises(GenerationRefused, match="invalid_instruction"):
            await s.start(editor, first, Action.INSTRUCT, {"instruction": "x"}, 1)
        assert await s.count("item_operations") == 0 and await balance(wk, business) == 7

        asked = await s.start(editor, first, Action.REGENERATE, {}, 1)
        assert (asked.work, asked.credits, asked.dropped) == (Work.NEW_VISUAL, 2, ())
        assert await balance(wk, business) == 5
        assert await holds(wk, business, asked.job_id) == [
            (operation_key(asked.job_id), "held")]
        running = (await detail(sets, viewer, campaign, set_id)).operations[first.id]
        assert running.running and running.requested_by == editor.user_id
        assert (running.action, running.base_version_id) == (Action.REGENERATE, v1.id)
        with pytest.raises(GenerationRefused, match="item_in_progress"):
            await s.start(owner, first, Action.OVERLAY, DISCOUNT, 1)
        with pytest.raises(GenerationRefused, match="item_in_progress"):
            await sets.request(owner, campaign, check_request(3, ["warm"], None),
                               await revision(api, owner, campaign), GATE)
        with pytest.raises(GenerationRefused, match="item_in_progress"):
            await sets.retry_missing(owner, campaign, set_id, before.set.revision, GATE)

        # The database's own rules, for each role, past the store.
        assert await s.raw_operation(editor, first, asked.job_id, v1.id) == "23505"
        assert await s.raw_operation(viewer, second, asked.job_id, v1.id) == "AD007"
        assert await s.raw_operation(editor, second, asked.job_id, v1.id) == "23514"
        for refused in (
            await as_member(api, owner, "update adaura.item_operations set status = 'done'"
                            " where id = %s", asked.operation_id),
            await as_member(api, owner, "delete from adaura.item_operations"),
            await as_member(api, owner, "insert into adaura.creative_versions (id) values (%s)",
                            uuid4()),
            await as_worker(wk, business, "insert into adaura.item_operations (id) values (%s)",
                            uuid4()),
            await as_worker(wk, business, "delete from adaura.item_operations"),
        ):
            assert refused == "42501"
        assert await as_worker(
            wk, business, "update adaura.item_operations set attempts = attempts + 2"
            " where id = %s", asked.operation_id) == "23514"
        # A version this job did not make is not its result.
        assert await as_worker(
            wk, business, "update adaura.item_operations set status = 'done',"
            " result_version_id = %s where id = %s", v1.id, asked.operation_id) == "23514"

        # Another item is free meanwhile: a free overlay, drawn by our own code.
        overlay = await s.start(editor, second, Action.OVERLAY, DISCOUNT, 1)
        assert (overlay.work, overlay.credits) == (Work.OVERLAY, 0)
        assert await s.worker.run(business, overlay.job_id, RENDER_TASK) == "succeeded"

        models = Counting(), Counting()
        worker = studio_worker(wk, storage, *models)
        assert await worker.run(business, asked.job_id, GENERATE_TASK) == "succeeded"
        assert await worker.run(business, asked.job_id, GENERATE_TASK) == "duplicate"
        after = await detail(sets, owner, campaign, set_id)
        v2 = after.versions[after.items[0].current_version_id]  # type: ignore[index]
        assert (v2.number, v2.origin, v2.parent_version_id) == (2, "regenerated", v1.id)
        assert (v2.operation_key, v2.model) == (operation_key(asked.job_id), FIXTURE_MODEL)
        assert v2.created_by == editor.user_id and v2.check_outcome in ("passed", "repaired")
        assert v2.asset_id != v1.asset_id and (v2.width, v2.height) == (1080, 1350)
        others = [v.phash for v in before.versions.values() if v.phash]
        assert len(others) == 3 and all(hamming(v2.phash, h) >= 10 for h in others)  # type: ignore[arg-type]
        # The third visual and the texts were not touched.
        assert [i.current_version_id for i in after.items[2:]] == [
            i.current_version_id for i in before.items[2:]]
        assert await balance(wk, business) == 5
        assert await holds(wk, business, asked.job_id) == [
            (operation_key(asked.job_id), "settled")]
        rows = await usage(wk, business, asked.job_id)
        assert [(r[0], r[1], r[2], r[6]) for r in rows] == [
            ("image", "ok", 1, operation_key(asked.job_id))]
        done = await s.operation(asked.job_id)
        assert (done.status, done.attempts, done.result_version_id) == ("done", 1, v2.id)
        assert models[0].purposes == [ImagePurpose.VISUAL] and models[1].purposes == []

        # An instruction edits the picture the model made, with the edit model. The overlay
        # of the version it replaces is not carried over, and the answer says so.
        models = Counting(), Counting()
        instructed, edited = await s.do(
            editor, VISUAL, 2, Action.INSTRUCT, {"instruction": "Make the background darker"},
            studio_worker(wk, storage, *models))
        assert (instructed.work, instructed.credits, instructed.dropped) == (
            Work.EDIT_VISUAL, 2, ("overlay",))
        assert (edited.number, edited.origin, edited.overlays) == (3, "instructed", ())
        assert models[0].purposes == [] and models[1].purposes == [ImagePurpose.EDIT]
        assert [r[0] for r in await usage(wk, business, instructed.job_id)] == ["edit"]
        assert await balance(wk, business) == 3

        # One text is written again, in another tone, for less.
        rewritten, text = await s.do(owner, TEXT, 1, Action.REGENERATE, {"tone": "bold"})
        assert (rewritten.work, rewritten.credits) == (Work.WRITE_COPY, 1)
        assert text.copy is not None and (text.origin, text.copy["tone"]) == (
            "regenerated", "bold")
        assert check_copy(Copy.from_document(text.copy), Objective.SALES) == []
        assert [(r[0], r[1]) for r in await usage(wk, business, rewritten.job_id)] == [
            ("copy", "ok")]
        assert await balance(wk, business) == 2

        # A text is changed by hand: checked before anything is queued, then stored by the
        # worker like every other version.
        second_text, written = await s.shown(TEXT, 2)
        operations = await s.count("item_operations")
        with pytest.raises(GenerationRefused, match="invalid_edit") as broken:
            await s.start(owner, second_text, Action.EDIT,
                          {"primary_text": "Order at www.example.com"}, 1)
        assert broken.value.findings and await s.count("item_operations") == operations
        manual, edit = await s.do(owner, TEXT, 2, Action.EDIT,
                                  {"headline": "Shawls for the cold"})
        assert (manual.work, manual.credits) == (Work.EDIT_COPY, 0)
        assert edit.copy is not None and written.copy is not None
        assert (edit.origin, edit.model, edit.created_by) == ("edited", None, owner.user_id)
        assert edit.copy["headline"] == "Shawls for the cold"
        assert edit.copy["primary_text"] == written.copy["primary_text"]
        assert await usage(wk, business, manual.job_id) == []

        # Crop, then an overlay, then a restore of the picture the model made. Both are
        # drawn from that picture, so nothing is ever drawn twice.
        _, source = await s.shown(VISUAL, 3)
        _, cropped = await s.do(editor, VISUAL, 3, Action.CROP,
                                {"aspect": "1:1", "focus_x": 0.5, "focus_y": 0.2})
        assert (cropped.origin, cropped.crop, cropped.aspect) == (
            "cropped", Crop("1:1", 0.5, 0.2), "1:1")
        assert (cropped.width, cropped.height, cropped.parent_version_id) == (
            1080, 1080, source.id)
        assert Image.open(io.BytesIO((await s.file(cropped.asset_id))[0])).size == (1080, 1080)
        _, drawn = await s.do(editor, VISUAL, 3, Action.OVERLAY, DISCOUNT)
        assert (drawn.origin, drawn.crop, drawn.parent_version_id) == (
            "overlay", cropped.crop, source.id)
        assert [o.text for o in drawn.overlays] == ["30% OFF"] and drawn.model is None
        assert (drawn.width, drawn.height) == (1080, 1080)
        third, _ = await s.shown(VISUAL, 3)
        with pytest.raises(GenerationRefused, match="already_current"):
            await s.start(editor, third, Action.RESTORE, {"version_id": drawn.id}, 3)
        with pytest.raises(GenerationRefused, match="not_found"):
            await s.start(editor, third, Action.RESTORE, {"version_id": v1.id}, 3)
        _, restored = await s.do(editor, VISUAL, 3, Action.RESTORE, {"version_id": source.id})
        assert (restored.number, restored.origin) == (4, "restored")
        assert (restored.overlays, restored.crop, restored.aspect) == ((), None, source.aspect)
        assert restored.asset_id != source.asset_id and restored.phash == source.phash
        copied, original = await s.file(restored.asset_id), await s.file(source.asset_id)
        assert copied[0] == original[0] and copied[1] == original[1]
        assert hashlib.sha256(copied[0]).hexdigest() == copied[1]
        _, back = await s.do(owner, TEXT, 2, Action.RESTORE, {"version_id": written.id})
        assert (back.origin, back.copy) == ("restored", written.copy)
        assert await balance(wk, business) == 2  # the four free actions cost nothing

        # History: every version is still there, for every member, and for nobody else.
        entries = await studio.history(viewer, campaign, set_id, third.id)
        assert entries is not None
        assert [(e.version.number, e.action, e.shown) for e in entries] == [
            (4, Action.RESTORE, True), (3, Action.OVERLAY, False), (2, Action.CROP, False),
            (1, None, False)]
        assert all(e.current and e.kind is VISUAL and e.slot == 3 for e in entries)
        assert entries[0].operation_id is not None and entries[-1].operation_id is None
        assert await studio.history(owner_b, campaign, set_id, third.id) is None
        assert await studio.history(viewer, campaign, uuid4(), third.id) is None
        assert await studio.history(viewer, campaign, set_id, uuid4()) is None
        assert await s.count("item_operations", owner_b) == 0

        async def whole(member: Member) -> list[Any]:
            seen: list[Any] = []
            cursor: Cursor | None = None
            for _ in range(8):
                page = await studio.content_history(member, campaign, cursor, 4)
                assert page is not None and len(page.entries) <= 4
                seen += page.entries
                cursor = page.next_cursor
                if cursor is None:
                    break
            return seen

        everything = await whole(viewer)
        # Six delivered by the set, and one for each of the nine actions.
        assert len(everything) == 15 and len({e.version.id for e in everything}) == 15
        stamps = [(e.version.created_at, e.version.id) for e in everything]
        assert stamps == sorted(stamps, reverse=True)
        assert sum(e.shown for e in everything) == 6 and all(e.current for e in everything)
        assert sum(e.action is None for e in everything) == 6
        assert await studio.content_history(owner_b, campaign, None) is None

        # The campaign's picture changes while a paid action is waiting: nothing is made,
        # nothing is charged, and the item keeps what it showed.
        first, shown = await s.shown(VISUAL, 1)
        late = await s.start(editor, first, Action.REGENERATE, {}, shown.number)
        assert await balance(wk, business) == 0
        other = await ready_upload(s.assets, wk, storage, owner, AssetKind.PRODUCT, 200)
        current = await s.assets.creative_input(owner, campaign)
        await s.assets.save_creative_input(owner, campaign, [s.product, other], other,
                                           current.revision)
        assert await stage(api, owner, campaign) == "creative_input"
        assert await s.worker.run(business, late.job_id, GENERATE_TASK) == "failed"
        failed = await s.operation(late.job_id)
        assert (failed.status, failed.failure_code, failed.attempts) == (
            "failed", "inputs_changed", 0)
        assert await usage(wk, business, late.job_id) == []
        assert await holds(wk, business, late.job_id) == [
            (operation_key(late.job_id), "released")]
        assert await balance(wk, business) == 2
        assert (await s.shown(VISUAL, 1))[1].id == shown.id
        with pytest.raises(GenerationRefused, match="set_stale"):
            await s.start(editor, first, Action.OVERLAY, DISCOUNT, shown.number)
        # The history of a stale set reads the same; only "current" changed (FR-094).
        stale = await whole(viewer)
        assert [e.version.id for e in stale] == [e.version.id for e in everything]
        assert not any(e.current for e in stale)
        assert (await detail(sets, owner, campaign, set_id)).set.status is SetStatus.STALE

    run(urls, scenario, tenants)


def test_races_outages_and_dead_jobs_end_with_one_version_and_one_charge(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor = [await member_of(api, t, "a", p) for p in ("u1", "u2")]
        business = owner.business_id
        grant(urls[2], business, 14)
        s = await Studio(api, wk, storage, owner).deliver(urls[1])
        assert await balance(wk, business) == 7

        # A job that died for good: the reconciler ends the operation and gives the hold
        # back, and only then. The item can be worked on again.
        first, v1 = await s.shown(VISUAL, 1)
        dead = await s.start(editor, first, Action.REGENERATE, {}, 1)
        orphan = OrphanedGeneration(business, "operation", dead.operation_id)
        assert orphan not in await orphaned_generations(wk, 500)
        await reconcile_reservations(wk)
        assert (await s.operation(dead.job_id)).running and await balance(wk, business) == 5

        async def dies(ctx: TaskContext) -> None:
            raise JobFailure(FailureClass.INVALID_INPUT, "worker_died", "The worker stopped.")

        assert await run_durable(wk, business, dead.job_id, GENERATE_TASK, ITEM_POLICY,
                                 dies) == "failed"
        assert orphan in await orphaned_generations(wk, 500)
        await reconcile_reservations(wk)
        closed = await s.operation(dead.job_id)
        assert (closed.status, closed.failure_code) == ("failed", "attempts_exhausted")
        assert await holds(wk, business, dead.job_id) == [
            (operation_key(dead.job_id), "released")]
        assert await balance(wk, business) == 7
        assert orphan not in await orphaned_generations(wk, 500)
        # A message for the dead job arriving late makes nothing.
        assert await s.worker.run(business, dead.job_id, GENERATE_TASK) == "duplicate"
        assert (await s.shown(VISUAL, 1))[1].id == v1.id

        # A paid regenerate and a free overlay asked for the same item at the same moment:
        # one starts, the other is told the item is busy, and neither waits forever.
        raced = await asyncio.wait_for(asyncio.gather(
            s.start(editor, first, Action.REGENERATE, {}, 1),
            s.start(owner, first, Action.OVERLAY, DISCOUNT, 1),
            return_exceptions=True), 60)
        won = [r for r in raced if isinstance(r, Started)]
        lost = [r for r in raced if isinstance(r, GenerationRefused)]
        assert len(won) == 1 and [r.code for r in lost] == ["item_in_progress"], raced
        spent = won[0].credits
        assert await balance(wk, business) == 7 - spent
        assert await s.worker.run(business, won[0].job_id, task_of(won[0])) == "succeeded"
        _, shown = await s.shown(VISUAL, 1)
        assert shown.number == 2 and shown.job_id == won[0].job_id
        assert await s.count("creative_versions") == 7

        # The worker stores a result while the API starts another action on the same item.
        # Both take the campaign first, so one waits for the other and nothing deadlocks.
        second, _ = await s.shown(VISUAL, 2)
        drawing = await s.start(editor, second, Action.OVERLAY, DISCOUNT, 1)
        outcome, clash = await asyncio.wait_for(asyncio.gather(
            s.worker.run(business, drawing.job_id, RENDER_TASK),
            s.start(owner, second, Action.CROP, {"aspect": "1:1"}, 1),
            return_exceptions=True), 60)
        assert outcome == "succeeded"
        assert isinstance(clash, GenerationRefused), clash
        assert clash.code in ("item_in_progress", "stale_version")
        assert (await s.shown(VISUAL, 2))[1].number == 2

        # An outage is not the action's fault: the call is given back, the job retries, and
        # the hold is charged once when the picture arrives.
        third, _ = await s.shown(VISUAL, 3)
        waiting = await s.start(editor, third, Action.REGENERATE, {}, 1)
        model = Busy(waiting.job_id, 3)
        worker = studio_worker(wk, storage, model)
        assert await worker.run(business, waiting.job_id, GENERATE_TASK) == "retrying"
        paused = await s.operation(waiting.job_id)
        assert paused.running and paused.attempts == 0
        assert await holds(wk, business, waiting.job_id) == [
            (operation_key(waiting.job_id), "held")]
        model.down = False
        assert await worker.run(business, waiting.job_id, GENERATE_TASK) == "succeeded"
        assert [(r[0], r[1]) for r in await usage(wk, business, waiting.job_id)] == [
            ("image", "rate_limited"), ("image", "ok")]
        assert (await s.operation(waiting.job_id)).attempts == 1
        assert await balance(wk, business) == 5 - spent
        job = await PostgresJobStore(api).get(owner, waiting.job_id)
        assert job is not None and job.status is JobStatus.SUCCEEDED and job.attempt == 2

        # The worker stops after the picture is in storage and before the database knows.
        # The next attempt makes the picture again: one version, one charge, two calls.
        flaky = DiesAfterUpload(storage)
        worker = studio_worker(wk, flaky)
        _, shown = await s.shown(VISUAL, 2)
        versions = await s.count("creative_versions")
        killed = await s.start(editor, second, Action.REGENERATE, {}, shown.number)
        try:
            assert await worker.run(business, killed.job_id, GENERATE_TASK) == "retrying"
            assert len(flaky.keys) == 2 and await s.count("creative_versions") == versions
            assert (await s.operation(killed.job_id)).attempts == 1
            assert (await s.shown(VISUAL, 2))[1].id == shown.id
            assert await worker.run(business, killed.job_id, GENERATE_TASK) == "succeeded"
        finally:
            await storage.delete(flaky.keys[:2])  # the files no row points at
        assert await s.count("creative_versions") == versions + 1
        _, made = await s.shown(VISUAL, 2)
        assert (made.number, made.origin, made.overlays) == (shown.number + 1, "regenerated", ())
        assert await holds(wk, business, killed.job_id) == [
            (operation_key(killed.job_id), "settled")]
        assert [r[1] for r in await usage(wk, business, killed.job_id)] == ["ok", "ok"]
        assert (await s.operation(killed.job_id)).attempts == 2
        assert await balance(wk, business) == 3 - spent

    run(urls, scenario, tenants)
