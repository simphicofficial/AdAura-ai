"""An in-memory generation store for route tests. It applies the same domain rules, in the same
order, as the Postgres store, so the routes are tested against real refusals. Actions on one
item are in ``studio_fakes.py``, on the same sets, items and versions."""

from collections.abc import Callable
from dataclasses import replace
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

from adaura.adapters.content_state import Mark
from adaura.adapters.generations import GenerationSet, SetDetail, SetSummary, Version
from adaura.adapters.item_operations import Operation
from adaura.adapters.quotes import PaidRefused, QuoteLine, SetGate, SetQuote
from adaura.adapters.tenancy import Member
from adaura.domain.billing.spend_guard import Spend, check
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.generation import (
    COPY_OPERATION,
    COPY_VARIANTS,
    MAX_VISUALS,
    MIN_VISUALS,
    STAGE_GENERATING,
    STAGE_INPUT,
    VISUAL_OPERATION,
    CampaignState,
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    SetRequest,
    SetStatus,
    check_can_generate,
    copy_key,
    missing,
    outcome,
    ready_count,
    treatments,
    visual_key,
)
from tests.unit.creative_fakes import NOW

COPY = {"primary_text": "A lawn suit for summer.", "headline": "Summer lawn",
        "description": "Three piece", "hashtags": ["#lawn"], "cta": "SHOP_NOW",
        "language": "english", "tone": "warm"}


class FakeGenerations:
    def __init__(self, campaign_id: UUID) -> None:
        self.campaign_id = campaign_id
        image = uuid4()
        self.state = CampaignState(
            editable=True, stage=STAGE_INPUT, mode="product_only", plan_version_id=uuid4(),
            images=(image,), primary_image=image, fitting_id=None, brand_version=1)
        self.revision = 1
        self.objective = Objective.SALES
        self.credits = 20
        self.rates = {VISUAL_OPERATION: (1, 2), COPY_OPERATION: (1, 0)}
        self.spend = Spend(0, 0, 0)
        self.held: dict[UUID, list[str]] = {}
        self.sets: dict[UUID, GenerationSet] = {}
        self.items: dict[UUID, list[Item]] = {}
        self.versions: dict[UUID, Version] = {}
        # Studio actions, oldest first; ``studio_fakes.FakeStudio`` writes them.
        self.operations: list[Operation] = []
        # Each item's review and selection; ``review_fakes`` supplies them.
        self.marks: Callable[[tuple[Item, ...]], dict[UUID, Mark]] = lambda items: {}
        self.database_error: Exception | None = None

    # Pricing -----------------------------------------------------------------------------

    def _quote(self, visuals: int, *, copy: bool = True, new: bool = True) -> SetQuote:
        version, unit = self.rates[VISUAL_OPERATION]
        lines = [QuoteLine(VISUAL_OPERATION, visuals, unit, version)] if visuals else []
        if copy:
            lines.append(QuoteLine(COPY_OPERATION, 1, self.rates[COPY_OPERATION][1],
                                   self.rates[COPY_OPERATION][0]))
        copy_cost = self.rates[COPY_OPERATION][1] if copy else 0
        candidates = range(MAX_VISUALS, MIN_VISUALS - 1, -1) if new else range(visuals, 0, -1)
        best = next((n for n in candidates if n * unit + copy_cost <= self.credits), 0)
        return SetQuote(visuals, tuple(lines), self.credits, best)

    def _admit(self, visuals: int, gate: SetGate, *, copy: bool = True,
               new: bool = True) -> SetQuote:
        verdict = check(self.spend, gate.caps, NOW)
        if not verdict.allowed:
            assert verdict.code is not None
            raise PaidRefused(verdict.code, resets_at=verdict.resets_at,
                              retry_after=verdict.retry_after(NOW))
        if not gate.provider_on:
            raise PaidRefused("generation_unavailable")
        quote = self._quote(visuals, copy=copy, new=new)
        if gate.quote_token is not None and gate.quote_token != quote.token:
            raise PaidRefused("quote_changed", set_quote=quote)
        if not quote.affordable:
            raise PaidRefused("insufficient_credits", set_quote=quote)
        return quote

    # Reads -------------------------------------------------------------------------------

    def _current(self, found: GenerationSet) -> bool:
        return (found.status is not SetStatus.STALE
                and found.input_fingerprint == self.state.fingerprint)

    def _detail(self, found: GenerationSet) -> SetDetail:
        items = tuple(self.items[found.id])
        versions = {i.current_version_id: self.versions[i.current_version_id]
                    for i in items if i.current_version_id}
        absent = missing(items)
        current = self._current(found)
        quote = None
        if (current and not absent.nothing and self.state.editable
                and found.status is not SetStatus.RUNNING):
            quote = self._quote(len(absent.visuals), copy=bool(absent.copy), new=False)
        ids = {item.id for item in items}
        latest = {op.item_id: op for op in self.operations if op.item_id in ids}
        return SetDetail(found, items, versions, current, self.state.editable, absent, quote,
                         latest, self.marks(items))

    async def quote(self, member: Member, campaign_id: UUID,
                    target_visuals: int) -> SetQuote | None:
        return self._quote(target_visuals) if campaign_id == self.campaign_id else None

    async def recent(self, member: Member, campaign_id: UUID) -> list[SetSummary] | None:
        if campaign_id != self.campaign_id:
            return None
        return [SetSummary(found, ready_count(self.items[found.id], ItemKind.VISUAL),
                           ready_count(self.items[found.id], ItemKind.COPY),
                           self._current(found))
                for found in reversed(list(self.sets.values()))]

    async def get(self, member: Member, campaign_id: UUID, set_id: UUID) -> SetDetail | None:
        found = self.sets.get(set_id)
        if campaign_id != self.campaign_id or found is None:
            return None
        return self._detail(found)

    # Writes ------------------------------------------------------------------------------

    async def request(self, member: Member, campaign_id: UUID, wanted: SetRequest,
                      expected_revision: int, gate: SetGate) -> tuple[SetDetail, UUID]:
        if campaign_id != self.campaign_id:
            raise GenerationRefused("not_found")
        fingerprint = check_can_generate(self.state)
        if self.revision != expected_revision:
            raise GenerationRefused("stale_revision")
        self._nothing_running()
        quote = self._admit(wanted.target_visuals, gate)
        if self.database_error is not None:
            raise self.database_error
        set_id, job_id = uuid4(), uuid4()
        self.credits -= quote.credits
        self.held[job_id] = [visual_key(job_id, s) for s in range(1, wanted.target_visuals + 1)]
        assert self.state.plan_version_id is not None
        self.sets[set_id] = GenerationSet(
            id=set_id, campaign_id=campaign_id, plan_version_id=self.state.plan_version_id,
            fitting_id=self.state.fitting_id, brand_version=self.state.brand_version,
            input_fingerprint=fingerprint, target_visuals=wanted.target_visuals,
            tones=wanted.tones, language="english", scene=wanted.scene,
            status=SetStatus.RUNNING, failure_code=None, job_id=job_id,
            requested_by=member.user_id, revision=1, created_at=NOW, updated_at=NOW)
        chosen = treatments(wanted.target_visuals, None)
        self.items[set_id] = [
            Item(uuid4(), ItemKind.VISUAL, slot + 1, treatment, ItemStatus.PENDING, 0, None, None)
            for slot, treatment in enumerate(chosen)
        ] + [Item(uuid4(), ItemKind.COPY, slot, None, ItemStatus.PENDING, 0, None, None)
             for slot in range(1, COPY_VARIANTS + 1)]
        self.state = replace(self.state, stage=STAGE_GENERATING)
        return self._detail(self.sets[set_id]), job_id

    def _nothing_running(self) -> None:
        if any(operation.running for operation in self.operations):
            raise GenerationRefused("item_in_progress")

    def open(self, campaign_id: UUID, set_id: UUID) -> GenerationSet:
        found = self.sets.get(set_id)
        if campaign_id != self.campaign_id or found is None:
            raise GenerationRefused("not_found")
        if not self.state.editable:
            raise GenerationRefused("content_locked")
        if found.status is SetStatus.RUNNING or self.state.stage == STAGE_GENERATING:
            raise GenerationRefused("generation_in_progress")
        if not self._current(found):
            raise GenerationRefused("set_stale")
        return found

    async def retry_missing(self, member: Member, campaign_id: UUID, set_id: UUID,
                            expected_revision: int, gate: SetGate) -> tuple[SetDetail, UUID]:
        found = self.open(campaign_id, set_id)
        if found.revision != expected_revision:
            raise GenerationRefused("stale_revision")
        self._nothing_running()
        absent = missing(self.items[set_id])
        if absent.nothing:
            raise GenerationRefused("nothing_missing")
        slots = [item.slot for item in absent.visuals]
        quote = self._admit(len(slots), gate, copy=bool(absent.copy), new=False)
        if self.database_error is not None:
            raise self.database_error
        job_id = uuid4()
        self.credits -= quote.credits
        self.held[job_id] = [visual_key(job_id, slot) for slot in slots]
        redo = {item.id for item in (*absent.visuals, *absent.copy)}
        self.items[set_id] = [replace(i, status=ItemStatus.PENDING) if i.id in redo else i
                              for i in self.items[set_id]]
        self.sets[set_id] = replace(found, status=SetStatus.RUNNING, job_id=job_id,
                                    revision=found.revision + 1)
        self.state = replace(self.state, stage=STAGE_GENERATING)
        return self._detail(self.sets[set_id]), job_id

    # What the worker would do ------------------------------------------------------------

    def version(self, item: Item, job_id: UUID, **fields: Any) -> Version:
        number = 1 + sum(1 for v in self.versions.values() if v.item_id == item.id)
        defaults: dict[str, Any] = {
            "id": uuid4(), "item_id": item.id, "number": number, "origin": "generated",
            "parent_version_id": None, "asset_id": None, "phash": None, "width": None,
            "height": None, "aspect": None, "copy": None, "overlays": (), "model": "fixture",
            "prompt_version": "v1", "operation_key": f"k:{uuid4()}", "job_id": job_id,
            "created_at": NOW + timedelta(seconds=len(self.versions)),
            "check_outcome": "passed", "check_findings": ()}
        version = Version(**{**defaults, **fields})
        self.versions[version.id] = version
        return version

    def deliver(self, set_id: UUID, visuals: int, texts: int, *, blocked: int = 0) -> None:
        """Close a running set as its worker would: the first ``visuals`` pending slots and
        ``texts`` pending texts are ready, the rest failed; undelivered holds are returned."""
        found = self.sets[set_id]
        done: list[Item] = []
        left = {ItemKind.VISUAL: visuals, ItemKind.COPY: texts}
        for item in self.items[set_id]:
            if item.status is not ItemStatus.PENDING:
                done.append(item)
                continue
            if left[item.kind] > 0:
                left[item.kind] -= 1
                if item.kind is ItemKind.VISUAL:
                    version = self.version(
                        item, found.job_id, asset_id=uuid4(), phash="0" * 16, width=1080,
                        height=1350, aspect="4:5", origin="repaired",
                        check_outcome="repaired",
                        check_findings=({"field": "image", "code": "dimensions"},),
                        operation_key=visual_key(found.job_id, item.slot))
                else:
                    version = self.version(item, found.job_id, copy=dict(COPY),
                                            operation_key=copy_key(found.job_id, item.slot))
                done.append(replace(item, status=ItemStatus.READY, attempts=1,
                                    current_version_id=version.id, failure_code=None,
                                    revision=item.revision + 1))
                continue
            if item.kind is ItemKind.VISUAL:
                self.credits += self.rates[VISUAL_OPERATION][1]
                if blocked > 0:
                    blocked -= 1
                    done.append(replace(item, status=ItemStatus.BLOCKED, attempts=2,
                                        failure_code="format_blocked"))
                    continue
            code = "not_distinct" if item.kind is ItemKind.VISUAL else "copy_invalid"
            done.append(replace(item, status=ItemStatus.FAILED, attempts=2, failure_code=code))
        self.items[set_id] = done
        result = outcome(ready_count(done, ItemKind.VISUAL), ready_count(done, ItemKind.COPY))
        failed = result.status is SetStatus.FAILED
        self.sets[set_id] = replace(found, status=result.status, revision=found.revision + 1,
                                    failure_code="not_distinct" if failed else None)
        self.state = replace(self.state, stage=result.stage)
        self.held.pop(found.job_id, None)
