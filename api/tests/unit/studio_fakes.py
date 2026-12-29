"""An in-memory studio store for route tests, on the sets, items and versions of a
``FakeGenerations``. It runs the real studio rules (``check_item``, ``plan_action``) in the
order the Postgres store does, so the routes are tested against real refusals. ``finish`` and
``fail`` end an action as its worker would."""

from collections.abc import Callable, Mapping
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

from adaura.adapters.item_operations import Operation
from adaura.adapters.quotes import PaidGate, PaidRefused, Quote
from adaura.adapters.studio import HISTORY_PAGE, HistoryEntry, HistoryPage, Started
from adaura.adapters.tenancy import Member
from adaura.domain.billing.spend_guard import check
from adaura.domain.campaigns.campaigns import Cursor
from adaura.domain.creative.generation import GenerationRefused, Item
from adaura.domain.creative.overlays import Overlay, merge
from adaura.domain.creative.studio import (
    ORIGINS,
    Action,
    Context,
    Crop,
    ItemFacts,
    Planned,
    Work,
    check_item,
    plan_action,
    source_of,
    work_for,
)
from tests.unit.creative_fakes import NOW
from tests.unit.generation_fakes import FakeGenerations

RATES = {"creative.item_regenerate": (1, 2), "creative.copy_regenerate": (1, 1),
         "creative.item_edit": (1, 2)}


class FakeStudio:
    def __init__(self, generations: FakeGenerations) -> None:
        self.g = generations
        self.rates = dict(RATES)
        self.planned: dict[UUID, Planned] = {}
        self.held: dict[UUID, int] = {}
        self.gates: list[tuple[Work, PaidGate]] = []
        self.database_error: Exception | None = None

    # Lookups ---------------------------------------------------------------------------

    def _item(self, item_id: UUID) -> tuple[UUID, Item] | None:
        return next(((set_id, item) for set_id, items in self.g.items.items()
                     for item in items if item.id == item_id), None)

    def by_job(self, job_id: UUID) -> Operation:
        return next(op for op in self.g.operations if op.job_id == job_id)

    def _replace(self, operation: Operation) -> None:
        self.g.operations = [operation if op.id == operation.id else op
                             for op in self.g.operations]

    def _admit(self, operation: str, gate: PaidGate) -> Quote:
        verdict = check(self.g.spend, gate.caps, NOW)
        if not verdict.allowed:
            assert verdict.code is not None
            raise PaidRefused(verdict.code, resets_at=verdict.resets_at,
                              retry_after=verdict.retry_after(NOW))
        if not gate.provider_on:
            raise PaidRefused("generation_unavailable")
        version, credits = self.rates[operation]
        quote = Quote(operation, credits, version, self.g.credits)
        if gate.rate_version is not None and gate.rate_version != version:
            raise PaidRefused("quote_changed", quote=quote)
        if not quote.affordable:
            raise PaidRefused("insufficient_credits", quote=quote)
        return quote

    # The store ---------------------------------------------------------------------------

    async def start(self, member: Member, campaign_id: UUID, set_id: UUID, item_id: UUID,
                    action: Action, args: Mapping[str, Any], expected_version: int,
                    gate: Callable[[Work], PaidGate]) -> Started:
        g = self.g
        found = g.open(campaign_id, set_id)
        located = self._item(item_id)
        if located is None or located[0] != set_id:
            raise GenerationRefused("not_found")
        item = located[1]
        work_for(action, item.kind, args.get("kind"))
        versions = {v.id: v for v in g.versions.values() if v.item_id == item_id}
        shown = versions.get(item.current_version_id) if item.current_version_id else None
        running = any(op.running and op.item_id == item_id for op in g.operations)
        check_item(ItemFacts(found.status, item, shown.number if shown else None, running,
                             len(versions)), expected_version)
        assert shown is not None
        planned = plan_action(action, args, Context(item.kind, shown, versions, g.objective))
        credits = 0
        if planned.spec.operation:
            chosen = gate(planned.work)
            self.gates.append((planned.work, chosen))
            credits = self._admit(planned.spec.operation, chosen).credits
        if self.database_error is not None:
            raise self.database_error
        job_id, operation_id = uuid4(), uuid4()
        g.credits -= credits
        self.held[job_id] = credits
        self.planned[job_id] = planned
        g.operations.append(Operation(
            id=operation_id, business_id=member.business_id, campaign_id=campaign_id,
            set_id=set_id, item_id=item_id, job_id=job_id, action=action,
            base_version_id=shown.id, params=planned.params, status="running", attempts=0,
            failure_code=None, result_version_id=None, requested_by=member.user_id,
            created_at=NOW, finished_at=None))
        return Started(operation_id, job_id, planned.work, credits, planned.dropped)

    def _entry(self, version: Any) -> HistoryEntry:
        located = self._item(version.item_id)
        assert located is not None
        set_id, item = located
        found = self.g.sets[set_id]
        made = next((op for op in self.g.operations if op.result_version_id == version.id),
                    None)
        return HistoryEntry(
            version=version, kind=item.kind, slot=item.slot, set_id=set_id,
            set_status=found.status, shown=item.current_version_id == version.id,
            current=self.g._current(found), action=made.action if made else None,
            operation_id=made.id if made else None)

    def _newest_first(self, item_id: UUID | None = None) -> list[Any]:
        return sorted((v for v in self.g.versions.values()
                       if item_id is None or v.item_id == item_id),
                      key=lambda v: (v.created_at, v.id), reverse=True)

    async def history(self, member: Member, campaign_id: UUID, set_id: UUID,
                      item_id: UUID) -> list[HistoryEntry] | None:
        located = self._item(item_id)
        if campaign_id != self.g.campaign_id or located is None or located[0] != set_id:
            return None
        versions = self._newest_first(item_id)
        return [self._entry(version) for version in versions] or None

    async def content_history(self, member: Member, campaign_id: UUID, after: Cursor | None,
                              limit: int = HISTORY_PAGE) -> HistoryPage | None:
        if campaign_id != self.g.campaign_id:
            return None
        rows = [v for v in self._newest_first()
                if after is None or (v.created_at, v.id) < (after.updated_at, after.id)]
        page = rows[:limit]
        more = len(rows) > limit
        return HistoryPage(tuple(self._entry(version) for version in page),
                           Cursor(page[-1].created_at, page[-1].id) if more else None)

    # What the worker would do ------------------------------------------------------------

    def finish(self, job_id: UUID) -> Any:
        """Store the new version, show it, charge the hold and end the operation."""
        g, operation, planned = self.g, self.by_job(job_id), self.planned[job_id]
        located = self._item(operation.item_id)
        assert located is not None
        set_id, item = located
        versions = {v.id: v for v in g.versions.values() if v.item_id == item.id}
        shown = versions[operation.base_version_id]
        source = source_of(shown, versions)
        params, work = planned.params, planned.work
        fields: dict[str, Any] = {"origin": ORIGINS[operation.action],
                                  "parent_version_id": shown.id}
        picture = {"asset_id": uuid4(), "phash": "1" * 16, "width": shown.width,
                   "height": shown.height, "aspect": shown.aspect}
        drawn = {**picture, "parent_version_id": source.id, "model": None,
                 "prompt_version": None, "overlays": shown.overlays, "crop": shown.crop}
        if work in (Work.NEW_VISUAL, Work.EDIT_VISUAL):
            fields |= picture
        elif work is Work.WRITE_COPY:
            fields |= {"copy": {**(shown.copy or {}), "headline": "A new headline",
                                "tone": params.get("tone") or (shown.copy or {}).get("tone")}}
        elif work is Work.CROP:
            crop = Crop.from_payload(params["crop"]) if params["crop"] else None
            fields |= {**drawn, "crop": crop, "aspect": crop.aspect if crop else source.aspect}
        elif work is Work.OVERLAY:
            wanted = params["overlay"]
            kept = merge(shown.overlays, Overlay.from_payload(wanted)) if wanted else ()
            fields |= {**drawn, "overlays": kept}
        elif work is Work.RESTORE:
            target = versions[UUID(params["version_id"])]
            fields |= {"parent_version_id": target.id, "copy": target.copy,
                       "overlays": target.overlays, "crop": target.crop, "model": None,
                       "prompt_version": None,
                       **({**picture, "aspect": target.aspect} if target.asset_id else {})}
        else:
            fields |= {"copy": params["copy"], "model": None, "prompt_version": None}
        version = g.version(item, job_id, created_by=operation.requested_by, **fields)
        g.items[set_id] = [replace(i, current_version_id=version.id, revision=i.revision + 1)
                           if i.id == item.id else i for i in g.items[set_id]]
        self.held.pop(job_id)
        self._replace(replace(operation, status="done", result_version_id=version.id,
                              finished_at=NOW))
        return version

    def fail(self, job_id: UUID, code: str) -> None:
        """End the operation with a reason: the item is unchanged and the hold goes back."""
        self.g.credits += self.held.pop(job_id)
        self._replace(replace(self.by_job(job_id), status="failed", failure_code=code,
                              finished_at=NOW))
