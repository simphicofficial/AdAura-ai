from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from adaura.api.main import app
from adaura.api.routes import health


def test_health_is_independent_of_backing_services() -> None:
    with TestClient(app) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "adaura-api"}
    assert UUID(response.headers["x-request-id"])


@pytest.mark.parametrize(
    ("postgres", "redis", "expected"), [(True, True, 200), (False, True, 503), (True, False, 503)]
)
def test_readiness_reports_each_dependency(
    monkeypatch: pytest.MonkeyPatch, postgres: bool, redis: bool, expected: int
) -> None:
    monkeypatch.setattr(health, "postgres_ready", AsyncMock(return_value=postgres))
    monkeypatch.setattr(health, "redis_ready", AsyncMock(return_value=redis))
    with TestClient(app) as client:
        response = client.get("/ready")
    assert response.status_code == expected
    assert response.json() == {
        "status": "ready" if expected == 200 else "unavailable",
        "postgres": postgres,
        "redis": redis,
    }


def test_health_contract_is_exported() -> None:
    paths = app.openapi()["paths"]
    assert paths["/health"]["get"]["operationId"] == "health"
    assert "503" in paths["/ready"]["get"]["responses"]
