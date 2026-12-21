"""In-memory model and fitting stores for route tests. They apply the same domain rules, in the
same order, as the Postgres stores, so the routes are tested against real refusals."""

from dataclasses import replace
from datetime import UTC, datetime
from uuid import UUID, uuid4

from adaura.adapters.fittings import FittingInputs, Overview
from adaura.adapters.quotes import PaidGate, PaidRefused, Quote, Rate
from adaura.adapters.tenancy import Member
from adaura.domain.billing.spend_guard import Caps, Spend, check
from adaura.domain.creative.assets import AssetKind, AssetStatus
from adaura.domain.creative.fitting import (
    ON_MODEL,
    Decision,
    Fitting,
    FittingRefused,
    FittingStatus,
    decide,
    request_fitting,
    stale_fittings,
    superseded_by_acceptance,
)
from adaura.domain.creative.models import (
    FashionModel,
    ModelSource,
    ModelStatus,
    check_archive,
    check_consent,
    check_model_photo,
    check_selectable,
    clean_name,
    describe,
)

NOW = datetime(2026, 12, 7, 12, tzinfo=UTC)
CAPS = Caps(calls_per_business=200, usd_micros_per_business=5_000_000,
            usd_micros_global=50_000_000)


class FakeLedger:
    """Credits, the active rate and today's AI spend, shared by the fake stores."""

    def __init__(self) -> None:
        self.credits = 10
        self.rates = {"model.generate": (1, 4), "fitting.generate": (1, 4)}
        self.spend = Spend(0, 0, 0)
        self.held: list[str] = []

    def quote(self, operation: str) -> Quote:
        version, credits = self.rates[operation]
        return Quote(operation, credits, version, self.credits)

    def admit(self, operation: str, gate: PaidGate) -> Quote:
        verdict = check(self.spend, gate.caps, NOW)
        if not verdict.allowed:
            assert verdict.code is not None
            raise PaidRefused(verdict.code, resets_at=verdict.resets_at,
                              retry_after=verdict.retry_after(NOW))
        if not gate.provider_on:
            raise PaidRefused("generation_unavailable")
        quote = self.quote(operation)
        if gate.rate_version is not None and gate.rate_version != quote.rate_version:
            raise PaidRefused("quote_changed", quote=quote)
        return quote

    def hold(self, quote: Quote) -> None:
        if not quote.affordable:
            raise PaidRefused("insufficient_credits", quote=quote)
        self.credits -= quote.credits
        self.held.append(quote.operation)


class FakeQuotes:
    def __init__(self, ledger: FakeLedger) -> None:
        self.ledger = ledger

    async def quote(self, member: Member, operation: str) -> Quote:
        return self.ledger.quote(operation)

    async def rates(self, member: Member) -> list[Rate]:
        return [Rate(op, credits, version)
                for op, (version, credits) in sorted(self.ledger.rates.items())]


class FakeModels:
    def __init__(self, ledger: FakeLedger | None = None) -> None:
        self.ledger = ledger or FakeLedger()
        self.models: dict[UUID, FashionModel] = {}
        self.assets: dict[UUID, tuple[AssetKind, AssetStatus, bool]] = {}
        self.consents: dict[UUID, tuple[str, UUID]] = {}
        self.superseded_for: list[UUID] = []

    def photo(self, kind: AssetKind = AssetKind.MODEL_PHOTO,
              status: AssetStatus = AssetStatus.READY, removed: bool = False) -> UUID:
        asset_id = uuid4()
        self.assets[asset_id] = (kind, status, removed)
        return asset_id

    def ready(self, **changes: object) -> FashionModel:
        model = FashionModel(uuid4(), "Ayesha", ModelSource.UPLOADED, ModelStatus.READY, uuid4(),
                             None, None, None, None, 1, NOW)
        model = replace(model, **changes)  # type: ignore[arg-type]
        self.models[model.id] = model
        return model

    async def upload(self, member: Member, asset_id: UUID, display_name: str,
                     statement_version: str, confirmed: bool) -> FashionModel:
        version = check_consent(statement_version, confirmed)
        name = clean_name(display_name)
        kind, status, removed = self.assets.get(asset_id, (None, None, False))
        in_use = any(m.asset_id == asset_id for m in self.models.values())
        check_model_photo(kind, status, removed=removed, in_use=in_use)
        model = FashionModel(uuid4(), name, ModelSource.UPLOADED, ModelStatus.READY, asset_id,
                             None, None, None, None, 1, NOW)
        self.models[model.id] = model
        self.consents[model.id] = (version, member.user_id)
        return model

    async def generate(self, member: Member, display_name: str, appearance: str | None,
                       pose: str, direction: str,
                       gate: PaidGate) -> tuple[FashionModel, UUID]:
        name = clean_name(display_name)
        description = describe(appearance, pose, direction)
        quote = self.ledger.admit("model.generate", gate)
        self.ledger.hold(quote)
        job_id = uuid4()
        model = FashionModel(uuid4(), name, ModelSource.GENERATED, ModelStatus.GENERATING, None,
                             description, None, job_id, None, 1, NOW)
        self.models[model.id] = model
        return model, job_id

    async def list(self, member: Member, include_archived: bool) -> list[FashionModel]:
        return [m for m in self.models.values() if include_archived or m.archived_at is None]

    async def get(self, member: Member, model_id: UUID) -> FashionModel | None:
        return self.models.get(model_id)

    async def archive(self, member: Member, model_id: UUID,
                      expected_revision: int) -> FashionModel:
        model = check_archive(self.models.get(model_id), expected_revision)
        archived = replace(model, archived_at=NOW, revision=model.revision + 1)
        self.models[model_id] = archived
        self.superseded_for.append(model_id)
        return archived


class FakeFittings:
    """One campaign. ``mode``, ``editable``, ``model_id`` and ``primary`` are its inputs."""

    def __init__(self, campaign_id: UUID, models: FakeModels) -> None:
        self.campaign_id = campaign_id
        self.models = models
        self.ledger = models.ledger
        self.mode = ON_MODEL
        self.editable = True
        self.revision = 1
        self.model_id: UUID | None = None
        self.primary: UUID | None = None
        self.fittings: list[Fitting] = []
        self.database_error: Exception | None = None

    def _inputs(self) -> FittingInputs:
        model = self.models.models.get(self.model_id) if self.model_id else None
        return FittingInputs(self.mode, self.editable, self.revision, model, self.primary)

    def _own(self, campaign_id: UUID) -> FittingInputs:
        if campaign_id != self.campaign_id:
            raise FittingRefused("not_found")
        return self._inputs()

    def _supersede(self, ids: tuple[UUID, ...]) -> None:
        self.fittings = [replace(f, status=FittingStatus.SUPERSEDED, revision=f.revision + 1)
                         if f.id in ids else f for f in self.fittings]

    def changed(self) -> None:
        """Call after moving an input, as the real stores do in the same transaction."""
        self._supersede(stale_fittings(self.fittings, self._inputs().fingerprint))

    def deliver(self, fitting_id: UUID) -> None:
        self.fittings = [replace(f, status=FittingStatus.GENERATED, result_asset_id=uuid4(),
                                 revision=f.revision + 1) if f.id == fitting_id else f
                         for f in self.fittings]

    def _overview(self) -> Overview:
        return Overview(self.campaign_id, self._inputs(), tuple(self.fittings))

    async def select_model(self, member: Member, campaign_id: UUID, model_id: UUID | None,
                           expected_revision: int) -> Overview:
        if self.database_error is not None:
            raise self.database_error
        inputs = self._own(campaign_id)
        if not inputs.editable:
            raise FittingRefused("content_locked")
        if inputs.revision != expected_revision:
            raise FittingRefused("stale_revision")
        if inputs.mode != ON_MODEL:
            raise FittingRefused("not_on_model")
        if model_id is not None:
            check_selectable(self.models.models.get(model_id))
        self.model_id = model_id
        self.revision += 1
        self.changed()
        return self._overview()

    async def request(self, member: Member, campaign_id: UUID,
                      gate: PaidGate) -> tuple[Fitting, UUID]:
        if self.database_error is not None:
            raise self.database_error
        inputs = self._own(campaign_id)
        fingerprint = request_fitting(inputs.mode, inputs.editable, inputs.model,
                                      inputs.primary_image, self.fittings)
        assert inputs.model is not None and inputs.primary_image is not None
        quote = self.ledger.admit("fitting.generate", gate)
        self.ledger.hold(quote)
        job_id = uuid4()
        fitting = Fitting(uuid4(), campaign_id, inputs.model.id, inputs.primary_image,
                          fingerprint, FittingStatus.GENERATING, None, None, job_id, None, None,
                          1, NOW)
        self.fittings.insert(0, fitting)
        return fitting, job_id

    async def overview(self, member: Member, campaign_id: UUID) -> Overview | None:
        return self._overview() if campaign_id == self.campaign_id else None

    async def decide(self, member: Member, campaign_id: UUID, fitting_id: UUID,
                     decision: Decision, expected_revision: int) -> Fitting:
        inputs = self._own(campaign_id)
        fitting = next((f for f in self.fittings if f.id == fitting_id), None)
        if fitting is None:
            raise FittingRefused("not_found")
        if not inputs.editable:
            raise FittingRefused("content_locked")
        status = decide(fitting.status, decision,
                        is_current=fitting.input_fingerprint == inputs.fingerprint)
        if fitting.revision != expected_revision:
            raise FittingRefused("stale_revision")
        if status is FittingStatus.ACCEPTED:
            self._supersede(superseded_by_acceptance(self.fittings, fitting_id))
        decided = replace(fitting, status=status, decided_by=member.user_id, decided_at=NOW,
                          revision=fitting.revision + 1)
        self.fittings = [decided if f.id == fitting_id else f for f in self.fittings]
        return decided
