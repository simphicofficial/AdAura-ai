"""In-memory state for the studio worker tests: the delivered set of
``generation_worker_state``, plus the operation rows and the reads only the studio makes."""

from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from generation_worker_state import BUSINESS, CAMPAIGN, SlotModel, State, put, shared

from adaura.adapters.credits import Reservation
from adaura.adapters.generations import MODEL_ORIGINS, Version
from adaura.adapters.item_operations import Operation
from adaura.adapters.studio import GENERATE_TASK, RENDER_TASK
from adaura.domain.creative.format_rules import Copy
from adaura.domain.creative.generation import Item, ItemStatus
from adaura.domain.creative.studio import ATTEMPTS, WORKS, Action, Work, operation_key, work_for
from adaura.workers import studio as worker
from adaura.workers.backups import Lineup
from tests.unit.creative_fakes import NOW

# What the fixture rates hold for each paid work.
CREDITS = {Work.NEW_VISUAL: 2, Work.EDIT_VISUAL: 2, Work.WRITE_COPY: 1}


class Studio:
    """A delivered set with its operation rows. ``ask`` does what the API does for an action;
    ``run`` delivers the job's message to the worker."""

    def __init__(self, s: State) -> None:
        self.s = s
        self.rows: dict[UUID, Operation] = {}
        # Its own model, so a test can tell an edit call from a new picture.
        self.edit_model = SlotModel(s)

    def ask(self, action: Action, item: Item, params: dict[str, Any] | None = None, *,
            held: bool = True) -> UUID:
        """A job, its hold when the work is paid, and the running operation row."""
        s = self.s
        assert s.set is not None and item.current_version_id is not None
        job_id, params = uuid4(), dict(params or {})
        s.jobs.append(job_id)
        work = work_for(action, item.kind, params.get("kind"))
        if WORKS[work].paid and held:
            key = operation_key(job_id)
            s.holds[key] = Reservation(uuid4(), key, CREDITS[work], CREDITS[work], 0, "held")
        self.rows[job_id] = Operation(
            id=uuid4(), business_id=BUSINESS, campaign_id=CAMPAIGN, set_id=s.set.id,
            item_id=item.id, job_id=job_id, action=action,
            base_version_id=item.current_version_id, params=params, status="running",
            attempts=0, failure_code=None, result_version_id=None,
            requested_by=s.set.requested_by, created_at=NOW, finished_at=None)
        s.job_id, s.job, s.code, s.message = job_id, None, None, None
        s.again(1)
        return job_id

    def operation(self, job_id: UUID | None = None) -> Operation:
        return self.rows[job_id or self.s.job_id]

    def by_id(self, operation_id: UUID) -> Operation:
        return next(o for o in self.rows.values() if o.id == operation_id)

    def change(self, operation_id: UUID, **fields: Any) -> None:
        found = self.by_id(operation_id)
        self.rows[found.job_id] = replace(found, **fields)

    def runtime(self, **options: Any) -> worker.StudioRuntime:
        limit = {"call_timeout": options.pop("call_timeout")} if "call_timeout" in options \
            else {}
        return worker.StudioRuntime(shared(self.s, **limit), Lineup(self.s.image_model),
                                    Lineup(self.edit_model), Lineup(self.s.copy_writer),
                                    **options)

    async def run(self, job_id: UUID | None = None, **options: Any) -> str:
        found = self.rows.get(job_id or self.s.job_id)
        paid = found is not None and WORKS[work_for(
            found.action, self.s.items[found.item_id].kind, found.params.get("kind"))].paid
        return await self.runtime(**options).run(
            BUSINESS, job_id or self.s.job_id, GENERATE_TASK if paid else RENDER_TASK)

    async def do(self, action: Action, item: Item, params: dict[str, Any] | None = None,
                 **options: Any) -> str:
        """Ask for an action and run its job once."""
        self.ask(action, item, params)
        return await self.run(**options)


def install(studio: Studio, monkeypatch: pytest.MonkeyPatch) -> None:
    """The operation rows and the studio's own reads, on top of ``generation_worker_state``'s
    fakes, which must be installed first."""
    s = studio.s

    async def operation_for_job(conn: Any, business_id: UUID, job_id: UUID) -> Operation | None:
        return studio.rows.get(job_id)

    async def load_operation(conn: Any, business_id: UUID,
                             operation_id: UUID) -> Operation | None:
        return studio.by_id(operation_id)

    async def item_versions(conn: Any, business_id: UUID, item_id: UUID) -> dict[UUID, Version]:
        return {v.id: v for v in s.versions.values() if v.item_id == item_id}

    async def count_call(conn: Any, operation_id: UUID) -> int | None:
        found = studio.by_id(operation_id)
        if not found.running or found.attempts >= ATTEMPTS:
            return None
        studio.change(operation_id, attempts=found.attempts + 1)
        return found.attempts + 1

    async def uncount_call(conn: Any, operation_id: UUID) -> None:
        found = studio.by_id(operation_id)
        if found.running and found.attempts > 0:
            studio.change(operation_id, attempts=found.attempts - 1)

    async def finish_operation(conn: Any, operation_id: UUID, version_id: UUID) -> bool:
        if not studio.by_id(operation_id).running:
            return False
        studio.change(operation_id, status="done", result_version_id=version_id,
                      finished_at=NOW)
        return True

    async def fail_operation(conn: Any, operation_id: UUID, code: str) -> bool:
        if not studio.by_id(operation_id).running:
            return False
        studio.change(operation_id, status="failed", failure_code=code, finished_at=NOW)
        return True

    async def other_hashes(conn: Any, business_id: UUID, set_id: UUID,
                           item_id: UUID) -> list[str]:
        return [v.phash for v in s.versions.values()
                if v.phash and v.origin in MODEL_ORIGINS and v.item_id != item_id]

    async def sibling_texts(conn: Any, business_id: UUID, set_id: UUID,
                            item_id: UUID) -> list[str]:
        return [Copy.from_document(s.shown(item).copy or {}).text for item in s.texts()
                if item.id != item_id and item.status is ItemStatus.READY]

    async def accent_of(conn: Any, business_id: UUID, campaign_id: UUID) -> str | None:
        return s.brand.get("accent_color")

    put(monkeypatch, {
        "operation_for_job": operation_for_job, "load_operation": load_operation,
        "item_versions": item_versions, "count_call": count_call,
        "uncount_call": uncount_call, "finish_operation": finish_operation,
        "fail_operation": fail_operation, "other_hashes": other_hashes,
        "sibling_texts": sibling_texts, "accent_of": accent_of,
    })
