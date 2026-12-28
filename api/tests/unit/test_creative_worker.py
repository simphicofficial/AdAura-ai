"""Model and fitting generation, and the two clean-up ticks, with the database replaced by
in-memory state and storage by a dictionary. The fixture image model draws real pictures and
the image check runs for real."""

import contextlib
import io
import logging
from collections.abc import AsyncIterator, Callable
from dataclasses import replace
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from PIL import Image
from test_asset_worker import FakeStorage

from adaura.adapters.ai.image import (
    FIXTURE_MODEL,
    PROMPT_VERSIONS,
    FixtureImageModel,
    GeneratedImage,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    ImageResult,
    UnavailableImageModel,
    draw_fixture,
    model_detail,
)
from adaura.adapters.ai_usage import UsageRecord
from adaura.adapters.assets import StoredFiles
from adaura.adapters.credits import Reservation
from adaura.adapters.fittings import FittingInputs
from adaura.adapters.image_processing import WORKING_SIDE, ImageChecker, working_copy
from adaura.adapters.jobs import Claim
from adaura.adapters.models import OrphanedGeneration, PurgeTarget
from adaura.adapters.storage import StorageRefused, StorageUnavailable
from adaura.domain.billing.entitlements import Entitlement, EntitlementSource, WriteMode
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.campaigns.jobs import FailureClass, JobStatus
from adaura.domain.creative.assets import AssetKind, ContentType, Rendition, object_key
from adaura.domain.creative.fitting import ON_MODEL, Fitting, FittingStatus
from adaura.domain.creative.models import (
    POSE_TEXT,
    FashionModel,
    ModelDescription,
    ModelSource,
    ModelStatus,
    Pose,
    failure_message,
)
from adaura.workers import backups, runtime
from adaura.workers import creative as worker
from adaura.workers.backups import Lineup
from tests.unit.creative_fakes import CAPS, NOW

pytestmark = pytest.mark.anyio
BUSINESS = uuid4()
CAMPAIGN = uuid4()
MODEL_PHOTO = uuid4()
GARMENT = uuid4()
PHOTO_KEY = object_key(BUSINESS, MODEL_PHOTO, Rendition.CLEAN, ContentType.PNG)
GARMENT_KEY = object_key(BUSINESS, GARMENT, Rendition.CLEAN, ContentType.JPEG)
BUSY = ImageModelError(FailureClass.RATE_LIMITED, "model_rate_limited", "busy")
USED_UP = ImageModelError(FailureClass.RATE_LIMITED, "model_quota_exhausted", "daily")
SILENT = ImageModelError(FailureClass.TRANSIENT, "model_unavailable", "silent")
REFUSED = ImageModelError(FailureClass.INVALID_INPUT, "model_refused", "no",
                          input_tokens=40, output_tokens=2)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"



def picture(colour: str, size: tuple[int, int] = (2400, 3000)) -> bytes:
    """A checked upload as storage holds it: larger than the copy a model is sent."""
    buffer = io.BytesIO()
    Image.new("RGB", size, colour).save(buffer, format="PNG")
    return buffer.getvalue()


class Cursor:
    def __init__(self, row: tuple[Any, ...] | None) -> None:
        self._row = row

    async def fetchone(self) -> tuple[Any, ...] | None:
        return self._row


class Conn:
    """Only the product text of a fitting's campaign is read with plain SQL."""

    def __init__(self, product: tuple[Any, ...] | None) -> None:
        self._product = product

    async def execute(self, query: str, params: Any = None) -> Cursor:
        assert "product_name" in query
        return Cursor(self._product)


class State:
    def __init__(self) -> None:
        self.job_id = uuid4()
        self.brand: dict[str, object] = {"primary_market": "Lahore", "target_audience": "Women"}
        described = ModelDescription("tall", Pose.STANDING_FRONT, "Plain studio.")
        self.generated_model = FashionModel(
            uuid4(), "Studio", ModelSource.GENERATED, ModelStatus.GENERATING, None, described,
            None, self.job_id, None, 1, NOW)
        self.library_model = FashionModel(
            uuid4(), "Ayesha", ModelSource.UPLOADED, ModelStatus.READY, MODEL_PHOTO, None,
            None, None, None, 1, NOW)
        self.models: dict[UUID, FashionModel] = {
            m.id: m for m in (self.generated_model, self.library_model)}
        self.inputs: FittingInputs | None = FittingInputs(
            ON_MODEL, True, 3, self.library_model, GARMENT)
        fingerprint = self.inputs.fingerprint
        assert fingerprint is not None
        self.fitting: Fitting | None = Fitting(
            uuid4(), CAMPAIGN, self.library_model.id, GARMENT, fingerprint,
            FittingStatus.GENERATING, None, None, self.job_id, None, None, 1, NOW)
        self.product: tuple[Any, ...] | None = ("Lawn suit", "Three piece, embroidered.")
        self.locked: list[bool] = []
        self.files: dict[UUID, StoredFiles] = {
            MODEL_PHOTO: StoredFiles(MODEL_PHOTO, ContentType.PNG, PHOTO_KEY, None, None, False),
            GARMENT: StoredFiles(GARMENT, ContentType.JPEG, GARMENT_KEY, None, None, False),
        }
        self.generated: dict[UUID, UUID] = {}
        self.recorded: list[dict[str, Any]] = []
        self.hold: str | None = "held"
        self.settled: list[int] = []
        self.writable = True
        self.spend = Spend(0, 0, 0)
        self.usage: list[UsageRecord] = []
        self.finish_trouble: list[Exception] = []
        self.settle_trouble: list[Exception] = []
        self.removed: list[UUID] = []
        self.files_removed: list[UUID] = []
        # The job.
        self.attempt = 1
        self.claimable = True
        self.owns_lease = True
        self.job: JobStatus | None = None
        self.code: str | None = None
        self.message: str | None = None
        self.retries: list[str] = []
        self.dead_letters: list[str] = []
        self.open_transactions = 0
        self.storage = FakeStorage()
        self.storage.files[PHOTO_KEY] = picture("navy")
        self.storage.files[GARMENT_KEY] = picture("maroon")
        self.image_model: Any = FixtureImageModel()
        # Set only when a test needs a fitting to use another model than a fashion model.
        self.fitting_model: Any = None
        self.backups: tuple[Any, ...] = ()
        # The model stored with each finished fashion model.
        self.made_by: list[str] = []

    @property
    def model(self) -> FashionModel:
        return self.models[self.generated_model.id]

    def again(self, attempt: int) -> None:
        """The message is delivered again as a later attempt."""
        self.attempt, self.claimable = attempt, True

    async def record(self, business_id: UUID, record: UsageRecord) -> None:
        assert business_id == BUSINESS and self.open_transactions == 0
        self.usage.append(record)


@pytest.fixture
def state(monkeypatch: pytest.MonkeyPatch) -> State:
    s = State()

    @contextlib.asynccontextmanager
    async def transaction(pool: Any, business_id: UUID) -> AsyncIterator[object]:
        assert business_id == BUSINESS
        s.open_transactions += 1
        try:
            yield Conn(s.product)
        finally:
            s.open_transactions -= 1

    async def start_job(conn: Any, job_id: UUID, name: str, lease: timedelta) -> Claim | None:
        if not s.claimable:
            return None
        s.claimable = False
        return Claim(job_id, uuid4(), s.attempt, 3, "creative.generate_model", "op")

    async def finish_job(conn: Any, job_id: UUID, status: JobStatus, message: str | None,
                         *, token: UUID | None = None, error_code: str | None = None) -> bool:
        if s.job is not None or not s.owns_lease:
            return False
        s.job, s.code, s.message = status, error_code, message
        return True

    async def schedule_retry(conn: Any, claim: Claim, delay: timedelta, code: str,
                             message: str) -> bool:
        s.retries.append(code)
        return True

    async def dead_letter_job(conn: Any, claim: Claim, task: str, reason: str,
                              detail: str | None) -> None:
        s.dead_letters.append(reason)

    async def nothing(*args: Any, **kwargs: Any) -> bool:
        return True

    async def load_model(conn: Any, business_id: UUID, model_id: UUID,
                         lock: bool = False) -> FashionModel | None:
        return s.models.get(model_id)

    async def load_fitting(conn: Any, business_id: UUID, fitting_id: UUID,
                           lock: bool = False) -> Fitting | None:
        return s.fitting if s.fitting is not None and s.fitting.id == fitting_id else None

    async def load_inputs(conn: Any, business_id: UUID, campaign_id: UUID,
                          lock: bool = False) -> FittingInputs | None:
        assert campaign_id == CAMPAIGN
        s.locked.append(lock)
        return s.inputs

    def trouble() -> None:
        if s.finish_trouble:
            raise s.finish_trouble.pop(0)

    async def finish_model(conn: Any, model_id: UUID, *, asset_id: UUID, model: str,
                           prompt_version: str) -> bool:
        trouble()
        row = s.models.get(model_id)
        if row is None or row.status is not ModelStatus.GENERATING:
            return False
        s.models[model_id] = replace(row, status=ModelStatus.READY, asset_id=asset_id)
        s.made_by.append(model)
        return True

    async def fail_model(conn: Any, model_id: UUID, code: str) -> bool:
        trouble()
        row = s.models.get(model_id)
        if row is None or row.status is not ModelStatus.GENERATING:
            return False
        s.models[model_id] = replace(row, status=ModelStatus.FAILED, failure_code=code)
        return True

    async def finish_fitting(conn: Any, fitting_id: UUID, *, status: FittingStatus,
                             asset_id: UUID, model: str, prompt_version: str) -> bool:
        trouble()
        if s.fitting is None or s.fitting.status is not FittingStatus.GENERATING:
            return False
        s.fitting = replace(s.fitting, status=status, result_asset_id=asset_id)
        return True

    async def fail_fitting(conn: Any, fitting_id: UUID, code: str) -> bool:
        trouble()
        if s.fitting is None or s.fitting.status is not FittingStatus.GENERATING:
            return False
        s.fitting = replace(s.fitting, status=FittingStatus.FAILED, failure_code=code)
        return True

    async def generated_asset(conn: Any, business_id: UUID, job_id: UUID) -> UUID | None:
        return s.generated.get(job_id)

    async def record_generated(conn: Any, business_id: UUID, asset_id: UUID, job_id: UUID,
                               **facts: Any) -> None:
        s.generated.setdefault(job_id, asset_id)
        s.recorded.append(facts)

    async def stored_files(conn: Any, asset_id: UUID) -> StoredFiles | None:
        return s.files.get(asset_id)

    async def brand_version(conn: Any, business_id: UUID) -> tuple[int, dict[str, object]]:
        return 1, s.brand

    async def reserve_credits(conn: Any, key: str, operation: str, job_id: UUID | None = None,
                              actor: UUID | None = None) -> Reservation | None:
        assert key.startswith(operation + ":")
        return None if s.hold is None else Reservation(uuid4(), key, 4, 4, 0, s.hold)

    async def settle_credits(conn: Any, reservation_id: UUID, charge: int) -> None:
        if s.settle_trouble:
            raise s.settle_trouble.pop(0)
        s.settled.append(charge)
        s.hold = "settled"

    async def current_entitlement(conn: Any) -> Entitlement:
        mode = WriteMode.FULL if s.writable else WriteMode.READ_ONLY
        return Entitlement("sandbox_starter", "Starter", 3, 1, mode, EntitlementSource.OVERRIDE)

    async def spend_today(conn: Any) -> Spend:
        return s.spend

    async def model_that_answered(conn: Any, job_id: UUID) -> str | None:
        return next((row.model for row in reversed(s.usage) if row.outcome == "ok"), None)

    async def mark_removed(conn: Any, asset_id: UUID) -> None:
        s.removed.append(asset_id)

    async def mark_files_removed(conn: Any, model_id: UUID) -> None:
        s.files_removed.append(model_id)

    # Storage must never run while a transaction holds a connection.
    def outside(call: Callable[..., Any]) -> Callable[..., Any]:
        async def guarded(*args: Any) -> Any:
            assert s.open_transactions == 0
            return await call(*args)
        return guarded

    for name in ("download", "upload", "delete"):
        setattr(s.storage, name, outside(getattr(s.storage, name)))

    for module in (runtime, worker, backups):
        monkeypatch.setattr(module, "business_transaction", transaction)
    monkeypatch.setattr(runtime, "start_job", start_job)
    monkeypatch.setattr(runtime, "finish_job", finish_job)
    monkeypatch.setattr(runtime, "schedule_retry", schedule_retry)
    monkeypatch.setattr(runtime, "dead_letter_job", dead_letter_job)
    monkeypatch.setattr(runtime, "notify_job_outcome", nothing)
    monkeypatch.setattr(runtime, "extend_lease", nothing)
    for name, fake in {
        "load_model": load_model, "load_fitting": load_fitting, "load_inputs": load_inputs,
        "finish_model": finish_model, "fail_model": fail_model,
        "finish_fitting": finish_fitting, "fail_fitting": fail_fitting,
        "generated_asset": generated_asset, "record_generated": record_generated,
        "stored_files": stored_files, "brand_version": brand_version,
        "reserve_credits": reserve_credits,
        "settle_credits": settle_credits, "current_entitlement": current_entitlement,
        "model_that_answered": model_that_answered, "mark_removed": mark_removed,
        "mark_files_removed": mark_files_removed,
    }.items():
        monkeypatch.setattr(worker, name, fake)
    for module in (worker, backups):
        monkeypatch.setattr(module, "spend_today", spend_today)
    return s


def creative(s: State) -> worker.CreativeRuntime:
    return worker.CreativeRuntime(None, Lineup(s.image_model, *s.backups),  # type: ignore[arg-type]
                                  Lineup(s.fitting_model or s.image_model), s.storage,
                                  ImageChecker(1), CAPS, s, clock=lambda: NOW)


async def make_model(s: State, *script: Any) -> str:
    if script:
        s.image_model = FixtureImageModel(script)
    return await creative(s).generate_model(BUSINESS, s.job_id, s.generated_model.id)


async def make_fitting(s: State, *script: Any) -> str:
    assert s.fitting is not None
    if script:
        s.image_model = FixtureImageModel(script)
    return await creative(s).generate_fitting(BUSINESS, s.job_id, s.fitting.id)


class Scripted:
    """An image model that runs a hook during the call and returns what it is given."""

    provider, model = "fixture", FIXTURE_MODEL

    def __init__(self, images: tuple[bytes, ...] = (), during: Callable[[], None] | None = None,
                 error: Exception | None = None) -> None:
        self.images, self.during, self.error = images, during, error
        self.calls: list[ImageRequest] = []

    async def generate(self, request: ImageRequest) -> ImageResult:
        self.calls.append(request)
        if self.during is not None:
            self.during()
        if self.error is not None:
            raise self.error
        images = self.images or (draw_fixture(request),)
        return ImageResult(tuple(GeneratedImage(data, "image/png") for data in images),
                           self.model, PROMPT_VERSIONS[request.purpose], 120, 1290)

    async def check(self) -> None:
        return None


# Success -----------------------------------------------------------------------------------


async def test_a_model_is_generated_stored_and_charged_once(state: State) -> None:
    assert await make_model(state) == "succeeded"
    asset_id = worker.generated_asset_id(state.job_id)
    assert state.model.status is ModelStatus.READY and state.model.asset_id == asset_id
    assert state.job is JobStatus.SUCCEEDED and state.message == worker.MODEL_READY
    assert state.settled == [4]
    # The files live under g/, apart from anything a member uploaded.
    clean = object_key(BUSINESS, asset_id, Rendition.CLEAN, ContentType.PNG, AssetKind.GENERATED)
    preview = object_key(BUSINESS, asset_id, Rendition.PREVIEW, ContentType.PNG,
                         AssetKind.GENERATED)
    assert f"/g/{asset_id}/" in clean
    assert state.storage.types == {clean: "image/png", preview: "image/jpeg"}
    [facts] = state.recorded
    assert (facts["clean_key"], facts["preview_key"]) == (clean, preview)
    assert (facts["width"], facts["height"]) == (1024, 1280)
    assert facts["byte_size"] == len(state.storage.files[clean]) and len(facts["sha256"]) == 64
    # The request: the fixed pose text, the business's words as data, no input images.
    [request] = state.image_model.calls
    assert request.purpose is ImagePurpose.MODEL
    assert request.detail == model_detail(POSE_TEXT[Pose.STANDING_FRONT], True)
    assert request.data == {"direction": "Plain studio.", "appearance": "tall",
                            "place": "Lahore"}
    assert request.images == () and request.seed == worker.seed_of(state.job_id)
    # One usage row for the one call.
    [usage] = state.usage
    assert (usage.outcome, usage.image_count, usage.capability) == ("ok", 1, "image")
    assert usage.operation_key == f"model.generate:{state.job_id}" and usage.attempt == 1
    assert (usage.provider, usage.model, usage.job_id) == ("fixture", FIXTURE_MODEL,
                                                          state.job_id)


async def test_a_model_without_an_appearance_comes_from_the_brands_market(state: State) -> None:
    described = ModelDescription(None, Pose.STANDING_THREE_QUARTER, "Outdoor light.")
    state.models[state.model.id] = replace(state.model, description=described)
    assert await make_model(state) == "succeeded"
    [request] = state.image_model.calls
    assert request.data == {"direction": "Outdoor light.", "place": "Lahore",
                            "audience": "Women"}
    assert request.detail == model_detail(POSE_TEXT[Pose.STANDING_THREE_QUARTER], False)


async def test_a_business_without_a_brand_still_gets_its_model(state: State) -> None:
    state.brand = {}
    assert await make_model(state) == "succeeded"
    assert set(state.image_model.calls[0].data) == {"direction", "appearance"}


async def test_a_fitting_is_made_from_the_model_and_the_garment(state: State) -> None:
    assert await make_fitting(state) == "succeeded"
    assert state.fitting is not None
    assert state.fitting.status is FittingStatus.GENERATED
    assert state.fitting.result_asset_id == worker.generated_asset_id(state.job_id)
    assert state.message == worker.FITTING_READY and state.settled == [4]
    [request] = state.image_model.calls
    assert request.purpose is ImagePurpose.FITTING and request.detail == ""
    assert [(i.label, i.data, i.content_type) for i in request.images] == [
        ("model", *working_copy(picture("navy"))), ("garment", *working_copy(picture("maroon")))]
    # A picture of one colour has no backdrop to tell the product from, so none is named.
    assert [i.colour for i in request.images] == [None, None]
    # The model gets reduced copies, never the full-size uploads.
    assert all(max(Image.open(io.BytesIO(i.data)).size) <= WORKING_SIDE for i in request.images)
    assert request.data == {"product_name": "Lawn suit",
                            "product_description": "Three piece, embroidered."}
    # The campaign row is locked when the result is delivered, not while the model works.
    assert state.locked == [False, True]
    assert state.usage[0].operation_key == f"fitting.generate:{state.job_id}"


async def test_a_fitting_uses_its_own_model_and_is_metered_under_it(state: State) -> None:
    state.fitting_model = FixtureImageModel()
    state.fitting_model.model = "fixture-fitting"
    assert await make_fitting(state) == "succeeded"
    assert len(state.fitting_model.calls) == 1 and state.image_model.calls == []
    assert [row.model for row in state.usage] == ["fixture-fitting"]


async def test_a_fitting_for_a_campaign_without_product_text_sends_no_data(state: State) -> None:
    state.product = (None, None)
    assert await make_fitting(state) == "succeeded"
    assert state.image_model.calls[0].data == {}


async def test_the_first_usable_image_is_kept_and_the_rest_are_dropped(state: State) -> None:
    assert await make_model(state, 3) == "succeeded"
    assert len(state.storage.files) == 4  # the two inputs, one clean copy and one preview
    assert state.usage[0].image_count == 3 and state.settled == [4]


async def test_an_unusable_first_image_is_skipped(state: State) -> None:
    request = ImageRequest(ImagePurpose.MODEL, "", {}, (), 7)
    state.image_model = Scripted((b"not an image", draw_fixture(request)))
    assert await make_model(state) == "succeeded"
    [usage] = state.usage
    assert (usage.outcome, usage.image_count) == ("ok", 2)
    assert (usage.input_tokens, usage.output_tokens) == (120, 1290)


async def test_a_free_operation_delivers_without_a_settlement(state: State) -> None:
    state.hold = None  # a rate of 0 holds nothing
    assert await make_model(state) == "succeeded"
    assert state.settled == [] and state.model.status is ModelStatus.READY


# Refusals and bad output -------------------------------------------------------------------


@pytest.mark.parametrize(("script", "code", "outcome", "images"), [
    (REFUSED, "model_refused", "refused", 0),
    (0, "model_refused", "refused", 0),
    (b"not an image", "model_output_invalid", "invalid_output", 1),
    (ImageModelError(FailureClass.INVALID_INPUT, "model_gone", "gone"), "model_gone", "error",
     0),
    # Nothing is answered before tomorrow, so the job does not spend its retries on it.
    (USED_UP, "model_quota_exhausted", "rate_limited", 0),
])
async def test_a_call_without_a_usable_image_fails_at_once_and_charges_nothing(
        state: State, script: Any, code: str, outcome: str, images: int) -> None:
    assert await make_model(state, script) == "failed"
    assert state.model.status is ModelStatus.FAILED and state.model.failure_code == code
    assert (state.job, state.code) == (JobStatus.FAILED, code)
    assert state.settled == [0] and state.retries == [] and state.dead_letters == []
    assert state.recorded == [] and len(state.storage.files) == 2
    [usage] = state.usage
    assert (usage.outcome, usage.image_count) == (outcome, images)


async def test_a_refused_call_is_metered_with_the_tokens_it_used(state: State) -> None:
    await make_model(state, REFUSED)
    assert (state.usage[0].input_tokens, state.usage[0].output_tokens) == (40, 2)
    assert state.message == failure_message("model_refused")


async def test_a_used_up_daily_limit_is_explained_to_the_member(state: State) -> None:
    await make_model(state, USED_UP)
    assert state.message == "AdAura has reached its limit for today. Try again tomorrow."


async def test_a_switched_off_provider_fails_without_a_usage_row(state: State) -> None:
    state.image_model = UnavailableImageModel()
    assert await make_fitting(state) == "failed"
    assert state.fitting is not None and state.fitting.failure_code == "generation_unavailable"
    assert state.usage == [] and state.settled == [0]


# Retries -----------------------------------------------------------------------------------


@pytest.mark.parametrize("error", [BUSY, SILENT])
async def test_a_busy_or_silent_model_is_retried_and_then_given_up(
        state: State, error: ImageModelError) -> None:
    assert await make_model(state, error) == "retrying"
    assert state.retries == [error.code] and state.settled == []
    assert state.model.status is ModelStatus.GENERATING and state.job is None
    state.again(3)
    assert await make_model(state, error) == "failed"
    assert state.model.failure_code == error.code and state.code == error.code
    assert state.settled == [0] and state.dead_letters == []
    assert [u.attempt for u in state.usage] == [1, 3]
    assert state.usage[0].outcome == ("rate_limited" if error is BUSY else "error")


async def test_a_retry_after_a_busy_model_delivers_and_charges_once(state: State) -> None:
    assert await make_fitting(state, BUSY) == "retrying"
    state.again(2)
    assert await make_fitting(state) == "succeeded"
    assert state.settled == [4] and [u.outcome for u in state.usage] == ["rate_limited", "ok"]


@pytest.mark.parametrize("call", ["download", "upload"])
async def test_a_storage_outage_is_retried(state: State, call: str) -> None:
    state.storage.fail[call] = [StorageUnavailable("down")]
    assert await make_fitting(state) == "retrying"
    assert state.retries == ["storage_unavailable"] and state.settled == []
    assert state.fitting is not None and state.fitting.status is FittingStatus.GENERATING
    assert state.recorded == []


async def test_a_storage_outage_on_the_last_attempt_releases_the_hold(state: State) -> None:
    state.attempt = 3
    state.storage.fail["upload"] = [StorageRefused("denied")]
    assert await make_model(state) == "failed"
    assert state.model.failure_code == "storage_unavailable" and state.settled == [0]
    assert len(state.usage) == 1  # the call was made and is metered


async def test_an_unexpected_error_is_retried_then_recorded(
        state: State, caplog: pytest.LogCaptureFixture) -> None:
    state.image_model = Scripted(error=RuntimeError("boom"))
    with caplog.at_level(logging.CRITICAL):
        assert await make_model(state) == "retrying"
        assert state.retries == ["unexpected_error"] and state.usage[0].outcome == "error"
        state.again(3)
        assert await make_model(state) == "failed"
    assert state.model.failure_code == "attempts_exhausted" and state.settled == [0]
    assert state.code == "attempts_exhausted" and len(state.usage) == 2


# A crash, a duplicate and a lost lease -----------------------------------------------------


async def test_a_crash_after_storing_is_continued_without_another_call(
        state: State, caplog: pytest.LogCaptureFixture) -> None:
    state.finish_trouble = [ConnectionError("the database went away")]
    with caplog.at_level(logging.CRITICAL):
        assert await make_model(state) == "retrying"
    assert state.model.status is ModelStatus.GENERATING and state.settled == []
    assert len(state.recorded) == 1 and len(state.image_model.calls) == 1
    files = dict(state.storage.files)
    state.again(2)
    assert await make_model(state) == "succeeded"
    # The stored image is reused: no second call, no second upload, one charge.
    assert len(state.image_model.calls) == 1 and len(state.usage) == 1
    assert state.storage.files == files and len(state.recorded) == 1
    assert state.model.asset_id == worker.generated_asset_id(state.job_id)
    assert state.settled == [4] and state.job is JobStatus.SUCCEEDED


def with_backup(state: State, *script: Any) -> FixtureImageModel:
    """A first model that fails as scripted, and a backup that works."""
    state.image_model, backup = FixtureImageModel(script), FixtureImageModel()
    backup.model = "backup-model"
    state.backups = (backup,)
    return backup


async def test_a_backup_makes_the_model_and_a_crash_does_not_change_who_made_it(
        state: State, caplog: pytest.LogCaptureFixture) -> None:
    backup = with_backup(state, BUSY)
    state.finish_trouble = [ConnectionError("the database went away")]
    with caplog.at_level(logging.CRITICAL):
        assert await make_model(state) == "retrying"
    assert [(row.model, row.outcome) for row in state.usage] == [
        (state.image_model.model, "rate_limited"), ("backup-model", "ok")]
    state.again(2)
    assert await make_model(state) == "succeeded"
    # The first model is configured first, but the stored picture is the backup's.
    assert len(backup.calls) == 1 and state.made_by == ["backup-model"]
    assert state.settled == [4]


async def test_a_refused_model_is_not_taken_to_the_backup(state: State) -> None:
    backup = with_backup(state, REFUSED)
    assert await make_model(state) == "failed"
    assert backup.calls == [] and state.model.failure_code == "model_refused"


async def test_no_backup_is_asked_after_the_daily_cap(state: State) -> None:
    """The first call may be the one that reaches the cap, so it is read again."""
    backup = with_backup(state)

    class Last(FixtureImageModel):
        async def generate(self, request: ImageRequest) -> ImageResult:
            state.spend = Spend(CAPS.calls_per_business, 0, 0)
            raise BUSY

    state.image_model = Last()
    assert await make_model(state) == "retrying"
    assert backup.calls == [] and len(state.usage) == 1


async def test_a_duplicate_message_does_nothing(state: State) -> None:
    assert await make_fitting(state) == "succeeded"
    assert await make_fitting(state) == "duplicate"
    assert state.settled == [4] and len(state.image_model.calls) == 1


async def test_a_row_finished_by_an_earlier_attempt_only_ends_the_job(state: State) -> None:
    state.models[state.model.id] = replace(state.model, status=ModelStatus.READY)
    assert await make_model(state) == "decided"
    assert state.job is JobStatus.SUCCEEDED and state.settled == []
    assert state.image_model.calls == [] and state.usage == []


async def test_an_attempt_that_lost_its_lease_stops(state: State) -> None:
    state.owns_lease = False
    assert await make_model(state) == "lease_lost"
    assert state.job is None and state.retries == []


# Checks before any cost --------------------------------------------------------------------


async def test_a_removed_row_fails_the_job_and_releases_the_hold(state: State) -> None:
    del state.models[state.generated_model.id]
    assert await make_model(state) == "gone"
    assert (state.job, state.code, state.message) == (JobStatus.FAILED, "gone",
                                                     worker.GONE_MESSAGE)
    assert state.settled == [0] and state.image_model.calls == []


async def test_a_read_only_business_generates_nothing(state: State) -> None:
    state.writable = False
    assert await make_model(state) == "failed"
    assert state.model.failure_code == "read_only" and state.settled == [0]
    assert state.image_model.calls == [] and state.usage == []


async def test_a_released_hold_is_never_worked_unpaid(state: State) -> None:
    state.hold = "released"
    assert await make_model(state) == "failed"
    assert state.model.failure_code == "attempts_exhausted"
    assert state.settled == [] and state.image_model.calls == []


async def test_a_reached_cap_stops_the_job_before_the_call(
        state: State, caplog: pytest.LogCaptureFixture) -> None:
    state.spend = Spend(200, 0, 0)
    assert await make_model(state) == "failed"
    assert state.model.failure_code == "ai_budget_reached" and state.settled == [0]
    assert state.image_model.calls == []
    assert "ai_global_cap_reached" not in caplog.text


async def test_the_platform_cap_stops_the_job_and_alerts_the_operator(
        state: State, caplog: pytest.LogCaptureFixture) -> None:
    state.spend = Spend(0, 0, 50_000_000)
    with caplog.at_level(logging.ERROR):
        assert await make_fitting(state) == "failed"
    assert state.fitting is not None and state.fitting.failure_code == "ai_paused"
    assert state.settled == [0] and state.image_model.calls == []
    assert "ai_global_cap_reached" in caplog.text


@pytest.mark.parametrize("change", ["model", "image", "mode", "locked", "campaign"])
async def test_inputs_changed_before_the_call_fail_the_fitting_free(
        state: State, change: str) -> None:
    assert state.inputs is not None
    if change == "model":
        other = replace(state.library_model, id=uuid4())
        state.inputs = replace(state.inputs, model=other)
    elif change == "image":
        state.inputs = replace(state.inputs, primary_image=uuid4())
    elif change == "mode":
        state.inputs = replace(state.inputs, mode="product_only")
    elif change == "locked":
        state.inputs = replace(state.inputs, editable=False)
    else:
        state.inputs = None
    assert await make_fitting(state) == "failed"
    assert state.fitting is not None
    assert state.fitting.status is FittingStatus.FAILED
    assert state.fitting.failure_code == "inputs_changed" and state.code == "inputs_changed"
    assert state.settled == [0] and state.image_model.calls == [] and state.usage == []


@pytest.mark.parametrize("problem", ["no_row", "removed", "unchecked", "no_file"])
async def test_an_input_image_that_cannot_be_read_fails_the_fitting(
        state: State, problem: str) -> None:
    files = state.files[GARMENT]
    if problem == "no_row":
        del state.files[GARMENT]
    elif problem == "removed":
        state.files[GARMENT] = replace(files, removed=True)
    elif problem == "unchecked":
        state.files[GARMENT] = replace(files, clean_key=None)
    else:
        del state.storage.files[GARMENT_KEY]
    assert await make_fitting(state) == "failed"
    assert state.fitting is not None and state.fitting.failure_code == "inputs_changed"
    assert state.settled == [0] and state.image_model.calls == []


# Changes during the call -------------------------------------------------------------------


async def test_inputs_changed_during_the_call_deliver_a_superseded_fitting(
        state: State) -> None:
    def change() -> None:
        assert state.inputs is not None
        state.inputs = replace(state.inputs, primary_image=uuid4())

    state.image_model = Scripted(during=change)
    assert await make_fitting(state) == "succeeded"
    assert state.fitting is not None
    assert state.fitting.status is FittingStatus.SUPERSEDED
    assert state.fitting.result_asset_id == worker.generated_asset_id(state.job_id)
    # The image was made, so it is stored and charged.
    assert state.settled == [4] and state.message == worker.FITTING_SUPERSEDED
    assert state.usage[0].outcome == "ok"


async def test_a_fitting_removed_during_the_call_ends_as_gone(state: State) -> None:
    def remove() -> None:
        state.fitting = None

    state.image_model = Scripted(during=remove)
    assert await make_fitting(state) == "gone"
    assert (state.job, state.code) == (JobStatus.FAILED, "gone") and state.settled == [0]


async def test_a_fitting_decided_elsewhere_during_the_call_ends_as_gone(state: State) -> None:
    def supersede() -> None:
        assert state.fitting is not None
        state.fitting = replace(state.fitting, status=FittingStatus.SUPERSEDED)

    state.image_model = Scripted(during=supersede)
    assert await make_fitting(state) == "gone"
    assert state.settled == [0]


async def test_a_model_removed_during_the_call_ends_as_gone(state: State) -> None:
    def remove() -> None:
        del state.models[state.generated_model.id]

    state.image_model = Scripted(during=remove)
    assert await make_model(state) == "gone"
    assert state.settled == [0] and len(state.usage) == 1


def test_the_asset_id_and_the_seed_come_from_the_job() -> None:
    job = uuid4()
    assert worker.generated_asset_id(job) == worker.generated_asset_id(job) != job
    assert worker.generated_asset_id(job) != worker.generated_asset_id(uuid4())
    assert 0 <= worker.seed_of(job) <= 0x7FFFFFFF and worker.seed_of(job) == worker.seed_of(job)


# The reconcile tick ------------------------------------------------------------------------


async def test_the_reconciler_fails_orphaned_rows_and_releases_their_holds(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    assert state.fitting is not None
    hold = uuid4()
    limits: list[int] = []

    async def generations(pool: Any, limit: int) -> list[OrphanedGeneration]:
        limits.append(limit)
        assert state.fitting is not None
        return [OrphanedGeneration(BUSINESS, "model", state.generated_model.id),
                OrphanedGeneration(BUSINESS, "fitting", state.fitting.id)]

    async def reservations(pool: Any, limit: int) -> list[tuple[UUID, UUID]]:
        limits.append(limit)
        return [(BUSINESS, hold)]

    monkeypatch.setattr(worker, "orphaned_generations", generations)
    monkeypatch.setattr(worker, "orphaned_reservations", reservations)
    counts = await worker.reconcile_reservations(None, limit=7)  # type: ignore[arg-type]
    assert counts == {"generations": 2, "holds": 1, "errors": 0} and limits == [7, 7]
    assert state.model.failure_code == "attempts_exhausted"
    assert state.fitting.status is FittingStatus.FAILED
    assert state.fitting.failure_code == "attempts_exhausted"
    assert state.settled == [0]


async def test_the_reconciler_carries_on_past_a_row_it_cannot_fix(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    async def generations(pool: Any, limit: int) -> list[OrphanedGeneration]:
        assert state.fitting is not None
        return [OrphanedGeneration(BUSINESS, "model", state.generated_model.id),
                OrphanedGeneration(BUSINESS, "fitting", state.fitting.id)]

    async def reservations(pool: Any, limit: int) -> list[tuple[UUID, UUID]]:
        return [(BUSINESS, uuid4()), (BUSINESS, uuid4())]

    monkeypatch.setattr(worker, "orphaned_generations", generations)
    monkeypatch.setattr(worker, "orphaned_reservations", reservations)
    # The first model write and the first release fail.
    state.finish_trouble = [RuntimeError("one")]
    state.settle_trouble = [RuntimeError("two")]
    counts = await worker.reconcile_reservations(None)  # type: ignore[arg-type]
    assert counts == {"generations": 1, "holds": 1, "errors": 2}
    assert state.model.status is ModelStatus.GENERATING
    assert state.fitting is not None and state.fitting.status is FittingStatus.FAILED
    assert state.settled == [0]


async def test_the_reconciler_reports_nothing_when_nothing_is_orphaned(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    async def none(pool: Any, limit: int) -> list[Any]:
        return []

    monkeypatch.setattr(worker, "orphaned_generations", none)
    monkeypatch.setattr(worker, "orphaned_reservations", none)
    assert await worker.reconcile_reservations(None) == {  # type: ignore[arg-type]
        "generations": 0, "holds": 0, "errors": 0}


# The purge tick ----------------------------------------------------------------------------


def purge_targets(state: State, monkeypatch: pytest.MonkeyPatch,
                  *asset_ids: UUID) -> list[PurgeTarget]:
    targets = [PurgeTarget(BUSINESS, uuid4(), asset_id) for asset_id in asset_ids]

    async def to_purge(pool: Any, limit: int) -> list[PurgeTarget]:
        return targets

    monkeypatch.setattr(worker, "models_to_purge", to_purge)
    return targets


async def test_the_purge_deletes_an_archived_models_files_and_marks_the_rows(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    original = object_key(BUSINESS, MODEL_PHOTO, Rendition.ORIGINAL, ContentType.PNG)
    state.files[MODEL_PHOTO] = replace(state.files[MODEL_PHOTO], original_key=original,
                                       preview_key="preview")
    [target] = purge_targets(state, monkeypatch, MODEL_PHOTO)
    counts = await worker.purge_archived_models(None, state.storage)  # type: ignore[arg-type]
    assert counts == {"purged": 1, "errors": 0}
    assert state.storage.deleted == [original, PHOTO_KEY, "preview"]
    assert state.removed == [MODEL_PHOTO] and state.files_removed == [target.model_id]
    assert GARMENT_KEY in state.storage.files


async def test_the_purge_finishes_rows_whose_files_are_already_gone(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    state.files[MODEL_PHOTO] = replace(state.files[MODEL_PHOTO], removed=True)
    missing = uuid4()
    first, second = purge_targets(state, monkeypatch, MODEL_PHOTO, missing)
    counts = await worker.purge_archived_models(None, state.storage)  # type: ignore[arg-type]
    assert counts == {"purged": 2, "errors": 0} and state.storage.deleted == []
    assert state.removed == [MODEL_PHOTO, missing]
    assert state.files_removed == [first.model_id, second.model_id]


async def test_the_purge_stops_when_storage_is_down_and_marks_nothing(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    purge_targets(state, monkeypatch, MODEL_PHOTO, GARMENT)
    state.storage.fail["delete"] = [StorageUnavailable("down")]
    counts = await worker.purge_archived_models(None, state.storage)  # type: ignore[arg-type]
    assert counts == {"purged": 0, "errors": 1}
    assert state.removed == [] and state.files_removed == [] and state.storage.deleted == []


async def test_the_purge_carries_on_past_one_refused_delete(
        state: State, monkeypatch: pytest.MonkeyPatch) -> None:
    purge_targets(state, monkeypatch, MODEL_PHOTO, GARMENT)
    state.storage.fail["delete"] = [StorageRefused("denied")]
    counts = await worker.purge_archived_models(None, state.storage)  # type: ignore[arg-type]
    assert counts == {"purged": 1, "errors": 1}
    assert state.removed == [GARMENT] and state.storage.deleted == [GARMENT_KEY]
