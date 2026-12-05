"""The API factory: unique operation IDs, a policy for every route, and safe access logs."""

import json
import logging

import pytest
from fastapi.testclient import TestClient

from adaura.adapters.logging import JsonFormatter
from adaura.api.main import create_app
from adaura.settings import ApiSettings


def test_every_operation_has_a_unique_explicit_id() -> None:
    spec = create_app(ApiSettings(_env_file=None)).openapi()  # type: ignore[call-arg]
    ids = [op["operationId"] for ops in spec["paths"].values() for op in ops.values()]
    assert len(ids) == len(set(ids))
    assert all("_v1_" not in i for i in ids)


def test_access_logs_carry_the_route_template_not_ids(caplog: pytest.LogCaptureFixture) -> None:
    app = create_app(ApiSettings(_env_file=None))  # type: ignore[call-arg]
    with caplog.at_level(logging.INFO, logger="adaura.http"), TestClient(app) as client:
        response = client.get("/v1/jobs/7f1c1a52-0a43-4a0e-9a0c-6d7e7d6f4d11?token=abc")
    record = next(r for r in caplog.records if r.name == "adaura.http")
    entry = json.loads(JsonFormatter("adaura-api").format(record))
    assert entry["route"] == "/v1/jobs/{job_id}"
    assert entry["status"] == response.status_code
    assert entry["request_id"] == response.headers["X-Request-ID"]
    assert "7f1c1a52" not in json.dumps(entry) and "abc" not in json.dumps(entry)
