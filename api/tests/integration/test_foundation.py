import asyncio
import json
import os
import subprocess
import sys
from collections.abc import Iterator
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from redis import Redis

from adaura.api.main import app
from adaura.settings import ApiSettings, WorkerSettings

pytestmark = pytest.mark.integration


@pytest.fixture
def cloud_urls() -> tuple[str, str]:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    api_url = ApiSettings().database_url
    worker_url = WorkerSettings().worker_database_url
    if api_url is None or worker_url is None:
        pytest.fail("Cloud checks require ADAURA_DATABASE_URL and ADAURA_WORKER_DATABASE_URL.")
    return api_url.get_secret_value(), worker_url.get_secret_value()


@pytest.fixture
def worker_env() -> Iterator[dict[str, str]]:
    prefix = f"adaura-test-{uuid4()}"
    env = {**os.environ, "ADAURA_QUEUE_PREFIX": prefix}
    worker = subprocess.Popen([sys.executable, "-m", "adaura.workers.run", "interactive"], env=env)
    try:
        yield env
    finally:
        worker.terminate()
        try:
            worker.wait(timeout=10)
        except subprocess.TimeoutExpired:
            worker.kill()
            worker.wait(timeout=5)
        with Redis.from_url(WorkerSettings().redis_url.get_secret_value()) as redis:
            redis.delete(f"{prefix}:interactive")


def submit(env: dict[str, str], operation_id: str, *options: str) -> dict[str, str]:
    command = [
        sys.executable,
        "-m",
        "adaura.workers.smoke",
        "--operation-id",
        operation_id,
        *options,
    ]
    output = subprocess.check_output(command, env=env, text=True, timeout=120)
    return json.loads(output)


def test_redis_worker_acknowledges_graph_run(worker_env: dict[str, str]) -> None:
    operation_id = str(uuid4())
    receipt = submit(worker_env, operation_id)
    assert receipt["operation_id"] == operation_id
    assert receipt["status"] == "acknowledged"
    assert receipt["task_id"]


def test_runtime_roles_have_scoped_access(cloud_urls: tuple[str, str]) -> None:
    api_url, worker_url = cloud_urls
    with psycopg.connect(api_url, autocommit=True) as api:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            api.execute("select operation_id from adaura_internal.smoke_results limit 1")
    with psycopg.connect(worker_url, autocommit=True) as worker:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            worker.execute(
                "update adaura_internal.smoke_results set completed_at = now() where false"
            )


def test_cloud_readiness(cloud_urls: tuple[str, str]) -> None:
    with TestClient(app, backend_options={"loop_factory": asyncio.SelectorEventLoop}) as client:
        response = client.get("/ready")
    assert response.status_code == 200, response.text
    assert response.json() == {"status": "ready", "postgres": True, "redis": True}


def test_duplicate_deliveries_preserve_one_cloud_receipt(
    cloud_urls: tuple[str, str], worker_env: dict[str, str]
) -> None:
    operation_id = str(uuid4())
    first, replay = [submit(worker_env, operation_id, "--persist") for _ in range(2)]
    assert first["task_id"] != replay["task_id"]
    assert first["operation_id"] == replay["operation_id"] == operation_id
    assert first["status"] == replay["status"] == "persisted"
    assert first["completed_at"] == replay["completed_at"]
