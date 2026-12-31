"""Platform hardening from the P3 risk review: the database connection budget, one Redis
consumer per worker process, pinned checkpoint tables and overlay text shaping."""

import asyncio
import hashlib
import importlib
import inspect
import os
import socket
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import ModuleType

import pytest
from PIL import features
from pydantic import ValidationError

from adaura.adapters.checkpointer import checkpoint_pool
from adaura.adapters.postgres import database_pool
from adaura.adapters.storage import UnavailableStorage
from adaura.settings import (
    STACK_CONNECTION_LIMIT,
    ApiSettings,
    Settings,
    WorkerSettings,
    stack_connections,
)

DATABASE = "postgresql://adaura_worker:pw@aws-0-x.pooler.supabase.com:5432/postgres?sslmode=require"
# The session pooler's pool size on the AdAura project, set by the owner on 2026-12-06.
POOLER_SIZE = 26
# Where the tasks of each worker pool are written. Publishing has none yet.
TASK_MODULES = {"interactive": "adaura.workers.tasks", "batch": "adaura.workers.batch_tasks"}
# Sent by the release check itself, never through the outbox.
SENT_DIRECTLY = {"adaura.foundation.smoke"}


def test_one_stack_fits_its_budget_and_two_fit_the_pooler() -> None:
    api = ApiSettings(_env_file=None)  # type: ignore[call-arg]
    worker = WorkerSettings(_env_file=None)  # type: ignore[call-arg]
    total = stack_connections(api, worker)
    assert total <= STACK_CONNECTION_LIMIT, "raise the budget only with the pooler size"
    # A deploy briefly runs the old and the new stack side by side.
    assert 2 * STACK_CONNECTION_LIMIT <= POOLER_SIZE
    assert total == 3 + (3 + 1) + 2 + 2 + 2


def test_pool_sizes_come_from_settings() -> None:
    worker = WorkerSettings(_env_file=None, batch_pool_size=5)  # type: ignore[call-arg]
    assert worker.pool_size("batch") == 5 and worker.pool_size("interactive") == 3
    assert worker.pool_size("publish") == 2 and worker.pool_size("scheduler") == 2
    assert database_pool(DATABASE, 5).max_size == 5 and database_pool(DATABASE).max_size == 2
    assert checkpoint_pool(DATABASE).max_size == 1 and checkpoint_pool(DATABASE, 2).max_size == 2
    # A new connection costs seconds, so one stays open, or as many as the caller asks for.
    assert database_pool(DATABASE, 5).min_size == 1
    assert database_pool(DATABASE, 5, keep_open=5).min_size == 5
    assert checkpoint_pool(DATABASE).min_size == 0  # used by one kind of work, now and then
    with pytest.raises(ValidationError):
        WorkerSettings(_env_file=None, batch_pool_size=0)  # type: ignore[call-arg]


@pytest.mark.parametrize(("serving", "size", "has_checkpoints"), [
    ("interactive", 3, True), ("batch", 2, False), ("publish", 2, False),
])
def test_each_worker_opens_only_its_share(
    monkeypatch: pytest.MonkeyPatch, serving: str, size: int, has_checkpoints: bool
) -> None:
    from adaura.workers import brokers, process

    fixed = WorkerSettings(_env_file=None, worker_database_url=DATABASE)  # type: ignore[call-arg]
    monkeypatch.setattr(brokers, "settings", fixed)
    monkeypatch.setattr(process, "serving", serving)
    sys.modules.pop("adaura.workers.resources", None)
    try:
        resources = importlib.import_module("adaura.workers.resources")
        assert resources.pool is not None and resources.pool.max_size == size
        assert (resources.checkpoints is not None) is has_checkpoints
        # No storage settings: checks fail as unavailable instead of crashing the worker.
        assert isinstance(resources.storage, UnavailableStorage)
    finally:
        sys.modules.pop("adaura.workers.resources", None)


@pytest.mark.parametrize(("error", "event"), [
    (None, None),
    ("gone", "ai_model_unusable"),
    ("network", "ai_model_check_failed"),
])
def test_the_image_model_is_checked_at_start_without_stopping_the_worker(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
    error: str | None, event: str | None,
) -> None:
    import asyncio

    from adaura.adapters.ai.image import ImageModelError
    from adaura.domain.campaigns.jobs import FailureClass
    from adaura.workers import brokers, process

    class Probe:
        provider, model = "gemini", "pinned-image-model"

        async def check(self) -> None:
            if error == "gone":
                raise ImageModelError(FailureClass.INVALID_INPUT, "model_gone", "gone")
            if error == "network":
                raise OSError("no route")

    fixed = WorkerSettings(_env_file=None, worker_database_url=DATABASE)  # type: ignore[call-arg]
    monkeypatch.setattr(brokers, "settings", fixed)
    monkeypatch.setattr(process, "serving", "batch")
    sys.modules.pop("adaura.workers.resources", None)
    try:
        resources = importlib.import_module("adaura.workers.resources")
        usable = asyncio.run(resources.check_model(Probe()))
    finally:
        sys.modules.pop("adaura.workers.resources", None)
    assert usable is (error is None)
    if event is None:
        assert "ai_model" not in caplog.text
    else:
        assert event in caplog.text and "pinned-image-model" in caplog.text
        assert ("code=model_gone" in caplog.text) is (error == "gone")


def test_every_worker_process_has_its_own_consumer_name() -> None:
    from adaura.workers import brokers

    host_and_pid = f"{socket.gethostname()}:{os.getpid()}:"
    assert brokers.CONSUMER_NAME.startswith(host_and_pid)
    # Replicas can share a hostname and a process ID, so the name also has a random part.
    assert len(brokers.CONSUMER_NAME) == len(host_and_pid) + 8
    for broker in brokers.brokers.values():
        assert broker.consumer_name == brokers.CONSUMER_NAME


def test_a_consumer_group_starts_at_a_valid_stream_position() -> None:
    """taskiq-redis passes ``consumer_id`` to XGROUP CREATE as the start ID. A value that is
    not a stream ID makes Redis refuse the group, the library only logs that at debug level,
    and the worker then fails on its first read."""
    from adaura.workers import brokers

    for broker in brokers.brokers.values():
        assert broker.consumer_id == brokers.GROUP_START_ID == "0"
        assert broker.mkstream is True
    # Redelivery is safe (the job lease decides), but live work must not be reclaimed: the
    # idle timeouts stay above the 10-minute cap on any single job.
    assert min(brokers.IDLE_TIMEOUT_MS.values()) >= 10 * 60_000


def test_the_pinned_checkpoint_tables_match_the_installed_library() -> None:
    """``setup()`` is never called at runtime, so a library upgrade that adds a migration
    would leave the tables behind. Fail here first: write the new DDL as a migration, raise
    the recorded version in it, then update this fingerprint."""
    from langgraph.checkpoint.postgres.base import BasePostgresSaver

    migrations = BasePostgresSaver.MIGRATIONS
    fingerprint = hashlib.sha256(
        "\n".join(" ".join(m.split()) for m in migrations).encode()).hexdigest()
    assert len(migrations) == 10
    assert fingerprint == "085124b3c20d25e519fcc5dad6af4c1945f8eaa5b1d31c175c3701dd69266a14"
    pinned = (Path(__file__).resolve().parents[2] / "supabase" / "migrations"
              / "20261205161837_campaign_planning.sql").read_text(encoding="utf-8")
    assert f"select generate_series(0, {len(migrations) - 1});" in pinned
    for name in ("checkpoints", "checkpoint_blobs", "checkpoint_writes"):
        assert f"create table adaura_checkpoint.{name} (" in pinned
        assert f"create index {name}_thread_id_idx on adaura_checkpoint.{name}" in pinned
    assert "task_path text not null default ''" in pinned


@pytest.mark.skipif(sys.platform != "linux",
                    reason="Workers run on Linux; Windows and macOS wheels lack FriBiDi.")
def test_text_shaping_is_available_for_urdu_overlays() -> None:
    assert features.check("raqm"), (
        "Pillow cannot shape right-to-left text. Install libfribidi0 (see api/Dockerfile).")


@pytest.mark.parametrize("url", [
    "http://project.supabase.co", "https://project.supabase.co/storage/v1",
    "https://project.supabase.co:8443", "https://user@project.supabase.co",
    "https://project.supabase.co.evil.example", "https://project.supabase.co?x=1", "project",
])
def test_the_storage_origin_must_be_the_project_itself(url: str) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, supabase_url=url)  # type: ignore[call-arg]


def test_storage_settings_are_optional_and_normalized() -> None:
    assert Settings(_env_file=None).supabase_url is None  # type: ignore[call-arg]
    made = Settings(_env_file=None, supabase_url="https://Project.supabase.co/",  # type: ignore[call-arg]
                    supabase_secret_key="sb_secret_x")
    assert made.supabase_url == "https://project.supabase.co"
    assert "sb_secret_x" not in repr(made) and made.storage_bucket == "adaura-private"


@contextmanager
def worker_tasks(monkeypatch: pytest.MonkeyPatch, pool: str) -> Iterator[ModuleType]:
    """The task module a worker of this pool loads, without what this computer's ``.env`` says."""
    from adaura.workers import brokers, process

    fixed = WorkerSettings(_env_file=None, worker_database_url=DATABASE)  # type: ignore[call-arg]
    monkeypatch.setattr(brokers, "settings", fixed)
    monkeypatch.setattr(process, "serving", pool)
    modules = ("adaura.workers.resources", TASK_MODULES[pool])
    for name in modules:
        sys.modules.pop(name, None)
    try:
        yield importlib.import_module(TASK_MODULES[pool])
    finally:
        for name in modules:
            sys.modules.pop(name, None)


@pytest.mark.parametrize("pool", TASK_MODULES)
def test_the_scheduler_hands_over_every_task_the_workers_know(
        monkeypatch: pytest.MonkeyPatch, pool: str) -> None:
    """A task missing from the relay's list is thrown away as unknown, and its work is never
    done: occasion emails were, until 28 December 2026."""
    from adaura.workers import brokers
    from adaura.workers.relay import ROUTES

    async def loaded() -> set[str]:  # the interactive tasks need a running loop
        with worker_tasks(monkeypatch, pool):
            return set(brokers.brokers[pool].local_task_registry)

    known = asyncio.run(loaded()) - SENT_DIRECTLY
    assert known == {task for task, routed in ROUTES.items() if routed == pool}


def test_a_batch_worker_takes_the_review_task_its_job_queues(
        monkeypatch: pytest.MonkeyPatch) -> None:
    """Reviews are queued on the batch pool. Without a batch worker that knows the task no
    review ever finishes and G2 stays blocked (critical point B6)."""
    from adaura.adapters.reviews import REVIEW_TASK
    from adaura.workers import brokers

    with worker_tasks(monkeypatch, "batch") as tasks:
        assert brokers.batch.find_task(REVIEW_TASK) is not None
        assert brokers.interactive.find_task(REVIEW_TASK) is None
        # The relay sends the job's payload as keyword arguments.
        assert {"business_id", "job_id", "review_id"} <= set(
            inspect.signature(tasks.review_content.original_func).parameters)
        assert tasks.reviews is not None and tasks.reviews.calls is tasks.calls
