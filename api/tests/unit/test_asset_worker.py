"""The upload check and the sweep, with the database replaced by in-memory state and storage
by a dictionary. The image checks themselves run for real."""

import contextlib
import io
from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from PIL import Image

from adaura.adapters.assets import PendingUpload, StaleUpload
from adaura.adapters.image_processing import ImageChecker
from adaura.adapters.jobs import Claim
from adaura.adapters.storage import (
    ObjectMissing,
    ObjectTooLarge,
    StorageRefused,
    StorageUnavailable,
)
from adaura.domain.campaigns.jobs import JobStatus
from adaura.domain.creative.assets import (
    VALIDATOR_VERSION,
    AssetStatus,
    ContentType,
    RejectionReason,
    Rendition,
    object_key,
)
from adaura.workers import assets as worker
from adaura.workers import runtime

pytestmark = pytest.mark.anyio
BUSINESS = uuid4()
ASSET = uuid4()
ORIGINAL = object_key(BUSINESS, ASSET, Rendition.ORIGINAL, ContentType.PNG)
CLEAN = object_key(BUSINESS, ASSET, Rendition.CLEAN, ContentType.PNG)
PREVIEW = object_key(BUSINESS, ASSET, Rendition.PREVIEW, ContentType.PNG)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def png(width: int = 800, height: int = 1000) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (10, 120, 60)).save(buffer, format="PNG")
    return buffer.getvalue()


def jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (800, 800), (10, 120, 60)).save(buffer, format="JPEG")
    return buffer.getvalue()


class FakeStorage:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.types: dict[str, str] = {}
        self.fail: dict[str, list[Exception]] = {}
        self.deleted: list[str] = []

    def _trouble(self, call: str) -> None:
        queued = self.fail.get(call)
        if queued:
            raise queued.pop(0)

    async def signed_upload(self, key: str) -> str:
        raise AssertionError("workers never sign uploads")

    async def signed_view(self, key: str, seconds: int) -> str:
        raise AssertionError("workers never sign views")

    async def download(self, key: str, max_bytes: int) -> bytes:
        self._trouble("download")
        if key not in self.files:
            raise ObjectMissing(key)
        if len(self.files[key]) > max_bytes:
            raise ObjectTooLarge(key)
        return self.files[key]

    async def upload(self, key: str, data: bytes, content_type: str) -> None:
        self._trouble("upload")
        self.files[key] = data
        self.types[key] = content_type

    async def delete(self, keys: list[str]) -> None:
        self._trouble("delete")
        for key in keys:
            self.files.pop(key, None)
            self.deleted.append(key)


class State:
    def __init__(self) -> None:
        self.upload: PendingUpload | None = PendingUpload(
            AssetStatus.PENDING, ORIGINAL, ContentType.PNG)
        self.ready: dict[str, Any] | None = None
        self.rejected: RejectionReason | None = None
        self.attempt = 1
        self.claimable = True
        self.job: JobStatus | None = None
        self.code: str | None = None
        self.message: str | None = None
        self.retries: list[str] = []
        self.dead_letters: list[str] = []
        self.open_transactions = 0
        self.storage = FakeStorage()


@pytest.fixture
def state(monkeypatch: pytest.MonkeyPatch) -> State:
    s = State()

    @contextlib.asynccontextmanager
    async def transaction(pool: Any, business_id: UUID) -> AsyncIterator[object]:
        assert business_id == BUSINESS
        s.open_transactions += 1
        try:
            yield object()
        finally:
            s.open_transactions -= 1

    async def start_job(conn: Any, job_id: UUID, name: str, lease: timedelta) -> Claim | None:
        if not s.claimable:
            return None
        s.claimable = False
        return Claim(job_id, uuid4(), s.attempt, 3, "assets.validate_upload", "op")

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

    async def dead_letter_job(conn: Any, claim: Claim, task: str, reason: str,
                              detail: str | None) -> None:
        s.dead_letters.append(reason)

    async def nothing(*args: Any, **kwargs: Any) -> bool:
        return True

    async def load_upload(conn: Any, asset_id: UUID) -> PendingUpload | None:
        assert asset_id == ASSET
        return s.upload

    async def record_ready(conn: Any, asset_id: UUID, **facts: Any) -> bool:
        if s.upload is None or s.upload.status is not AssetStatus.PENDING:
            return False
        s.ready = facts
        s.upload = PendingUpload(AssetStatus.READY, ORIGINAL, ContentType.PNG)
        return True

    async def record_rejected(conn: Any, asset_id: UUID, reason: RejectionReason) -> bool:
        if s.upload is None or s.upload.status is not AssetStatus.PENDING:
            return False
        s.rejected = reason
        s.upload = PendingUpload(AssetStatus.REJECTED, ORIGINAL, ContentType.PNG)
        return True

    # Storage and decoding must never run while a transaction holds a connection.
    original_download, original_upload = s.storage.download, s.storage.upload

    async def download(key: str, max_bytes: int) -> bytes:
        assert s.open_transactions == 0
        return await original_download(key, max_bytes)

    async def upload(key: str, data: bytes, content_type: str) -> None:
        assert s.open_transactions == 0
        await original_upload(key, data, content_type)

    s.storage.download = download  # type: ignore[method-assign]
    s.storage.upload = upload  # type: ignore[method-assign]

    for module in (runtime, worker):
        monkeypatch.setattr(module, "business_transaction", transaction)
    monkeypatch.setattr(runtime, "start_job", start_job)
    monkeypatch.setattr(runtime, "finish_job", finish_job)
    monkeypatch.setattr(runtime, "schedule_retry", schedule_retry)
    monkeypatch.setattr(runtime, "dead_letter_job", dead_letter_job)
    monkeypatch.setattr(runtime, "notify_job_outcome", nothing)
    monkeypatch.setattr(runtime, "extend_lease", nothing)
    monkeypatch.setattr(worker, "load_upload", load_upload)
    monkeypatch.setattr(worker, "record_ready", record_ready)
    monkeypatch.setattr(worker, "record_rejected", record_rejected)
    return s


async def check(s: State) -> str:
    return await worker.validate_upload(None, s.storage, ImageChecker(1), BUSINESS,  # type: ignore[arg-type]
                                        uuid4(), ASSET)


async def test_a_good_image_becomes_ready_with_its_copies_stored(state: State) -> None:
    state.storage.files[ORIGINAL] = png()
    assert await check(state) == "ready"
    assert state.job is JobStatus.SUCCEEDED and state.rejected is None
    assert state.ready is not None
    assert state.ready["clean_key"] == CLEAN and state.ready["preview_key"] == PREVIEW
    assert (state.ready["width"], state.ready["height"]) == (800, 1000)
    assert state.ready["byte_size"] == len(state.storage.files[CLEAN])
    assert state.ready["content_type"] is ContentType.PNG and len(state.ready["sha256"]) == 64
    assert state.storage.types == {CLEAN: "image/png", PREVIEW: "image/jpeg"}
    # The original stays in storage but nothing serves it.
    assert ORIGINAL in state.storage.files and state.storage.deleted == []
    assert VALIDATOR_VERSION == "image.v1"


async def test_a_duplicate_delivery_does_nothing(state: State) -> None:
    state.claimable = False
    assert await check(state) == "duplicate"
    assert state.job is None and state.storage.files == {}


@pytest.mark.parametrize(("stored", "reason"), [
    (b"GIF89a" + b"\x00" * 50, RejectionReason.UNSUPPORTED_TYPE),
    (b"\x89PNG\r\n\x1a\n" + b"junk" * 20, RejectionReason.CORRUPT),
    (None, RejectionReason.TOO_SMALL),
])
async def test_a_bad_file_is_rejected_and_its_original_deleted(
    state: State, stored: bytes | None, reason: RejectionReason
) -> None:
    state.storage.files[ORIGINAL] = stored if stored is not None else png(599, 900)
    assert await check(state) == reason.value
    assert state.rejected is reason and state.ready is None
    assert state.job is JobStatus.FAILED and state.code == reason.value
    assert state.message and state.dead_letters == []
    assert state.storage.files == {} and state.storage.deleted == [ORIGINAL]


async def test_bytes_that_disagree_with_the_declared_type_are_refused(state: State) -> None:
    state.storage.files[ORIGINAL] = jpeg()  # a real JPEG stored as original.png
    assert await check(state) == "unsupported_type"
    assert state.rejected is RejectionReason.UNSUPPORTED_TYPE
    assert CLEAN not in state.storage.files


async def test_completing_without_uploading_is_a_missing_upload(state: State) -> None:
    assert await check(state) == "missing_upload"
    assert state.rejected is RejectionReason.MISSING_UPLOAD
    assert state.job is JobStatus.FAILED and state.storage.deleted == []


async def test_a_stored_file_over_the_limit_is_too_large(state: State) -> None:
    state.storage.fail["download"] = [ObjectTooLarge("big")]
    state.storage.files[ORIGINAL] = b"x"
    assert await check(state) == "too_large"
    assert state.rejected is RejectionReason.TOO_LARGE
    assert state.storage.deleted == [ORIGINAL]


@pytest.mark.parametrize("call", ["download", "upload"])
async def test_storage_trouble_is_retried_while_attempts_remain(state: State, call: str) -> None:
    state.storage.files[ORIGINAL] = png()
    state.storage.fail[call] = [StorageUnavailable("down")]
    assert await check(state) == "retrying"
    assert state.retries == ["storage_unavailable"]
    assert state.job is None and state.rejected is None and state.ready is None


@pytest.mark.parametrize("error", [StorageUnavailable("down"), StorageRefused("denied")])
async def test_the_last_attempt_rejects_instead_of_leaving_it_pending(
    state: State, error: Exception
) -> None:
    state.attempt = 3
    state.storage.files[ORIGINAL] = png()
    state.storage.fail["download"] = [error]
    assert await check(state) == "storage_unavailable"
    assert state.rejected is RejectionReason.STORAGE_UNAVAILABLE
    assert state.job is JobStatus.FAILED and state.code == "storage_unavailable"
    assert state.retries == [] and state.storage.deleted == []


async def test_a_retry_after_copies_were_stored_finishes_cleanly(state: State) -> None:
    state.storage.files[ORIGINAL] = png()
    state.storage.fail["upload"] = [StorageUnavailable("down")]
    assert await check(state) == "retrying"
    state.claimable, state.attempt = True, 2
    assert await check(state) == "ready"
    assert state.job is JobStatus.SUCCEEDED and set(state.storage.files) == {
        ORIGINAL, CLEAN, PREVIEW}


async def test_a_rejection_does_not_wait_for_the_delete(state: State) -> None:
    state.storage.files[ORIGINAL] = png(599, 900)
    state.storage.fail["delete"] = [StorageUnavailable("down")]
    assert await check(state) == "too_small"
    assert state.rejected is RejectionReason.TOO_SMALL and ORIGINAL in state.storage.files


async def test_an_asset_already_decided_is_left_alone(state: State) -> None:
    state.upload = PendingUpload(AssetStatus.READY, ORIGINAL, ContentType.PNG)
    assert await check(state) == "decided"
    assert state.job is JobStatus.SUCCEEDED and state.ready is None


async def test_an_asset_removed_before_or_during_the_check_fails_the_job(state: State) -> None:
    state.upload = None
    assert await check(state) == "gone"
    assert state.job is JobStatus.FAILED and state.code == "gone"


async def test_an_asset_removed_while_it_was_checked_is_not_marked(
    state: State, monkeypatch: pytest.MonkeyPatch
) -> None:
    state.storage.files[ORIGINAL] = png()

    async def swept(conn: Any, asset_id: UUID, **facts: Any) -> bool:
        return False

    monkeypatch.setattr(worker, "record_ready", swept)
    assert await check(state) == "gone"
    assert state.job is JobStatus.FAILED

    state.job, state.claimable = None, True
    state.storage.files[ORIGINAL] = png(599, 900)

    async def gone(conn: Any, asset_id: UUID, reason: RejectionReason) -> bool:
        return False

    monkeypatch.setattr(worker, "record_rejected", gone)
    assert await check(state) == "gone"


async def sweep(state: State, monkeypatch: pytest.MonkeyPatch,
                rows: list[StaleUpload]) -> tuple[dict[str, int], list[tuple[str, UUID]]]:
    done: list[tuple[str, UUID]] = []

    async def stale(pool: Any, limit: int) -> list[StaleUpload]:
        return rows

    async def forget(conn: Any, asset_id: UUID) -> None:
        done.append(("forgotten", asset_id))

    async def swept(conn: Any, asset_id: UUID) -> None:
        done.append(("swept", asset_id))

    monkeypatch.setattr(worker, "stale_uploads", stale)
    monkeypatch.setattr(worker, "forget_upload", forget)
    monkeypatch.setattr(worker, "mark_swept", swept)
    return await worker.sweep_uploads(None, state.storage), done  # type: ignore[arg-type]


async def test_the_sweep_deletes_files_then_forgets_or_marks(
    state: State, monkeypatch: pytest.MonkeyPatch
) -> None:
    abandoned, rejected = uuid4(), uuid4()
    state.storage.files = {"b/x/a/1/original.png": b"late", "b/x/a/2/original.jpg": b"late"}
    rows = [StaleUpload(BUSINESS, abandoned, "b/x/a/1/original.png", AssetStatus.PENDING),
            StaleUpload(BUSINESS, rejected, "b/x/a/2/original.jpg", AssetStatus.REJECTED)]
    counts, done = await sweep(state, monkeypatch, rows)
    assert counts == {"forgotten": 1, "swept": 1, "errors": 0}
    assert done == [("forgotten", abandoned), ("swept", rejected)]
    assert state.storage.files == {}


async def test_the_sweep_stops_when_storage_is_down_and_touches_no_row(
    state: State, monkeypatch: pytest.MonkeyPatch
) -> None:
    state.storage.fail["delete"] = [StorageUnavailable("down")]
    rows = [StaleUpload(BUSINESS, uuid4(), "b/x/a/1/original.png", AssetStatus.PENDING),
            StaleUpload(BUSINESS, uuid4(), "b/x/a/2/original.png", AssetStatus.PENDING)]
    counts, done = await sweep(state, monkeypatch, rows)
    assert counts == {"forgotten": 0, "swept": 0, "errors": 1} and done == []


async def test_one_bad_row_does_not_stop_the_sweep(
    state: State, monkeypatch: pytest.MonkeyPatch
) -> None:
    state.storage.fail["delete"] = [StorageRefused("odd")]
    kept = uuid4()
    rows = [StaleUpload(BUSINESS, uuid4(), "b/x/a/1/original.png", AssetStatus.PENDING),
            StaleUpload(BUSINESS, kept, "b/x/a/2/original.png", AssetStatus.PENDING)]
    counts, done = await sweep(state, monkeypatch, rows)
    assert counts == {"forgotten": 1, "swept": 0, "errors": 1}
    assert done == [("forgotten", kept)]
    assert await sweep(state, monkeypatch, []) == ({"forgotten": 0, "swept": 0, "errors": 0}, [])
