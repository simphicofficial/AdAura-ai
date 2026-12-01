import asyncio
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from adaura.api.main import app
from adaura.api.routes import health
from adaura.settings import ApiSettings
from adaura.workflows.smoke import compile_smoke


def test_unconfigured_database_has_no_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ADAURA_DATABASE_URL", "")
    monkeypatch.setattr("adaura.api.main.ApiSettings", lambda: ApiSettings(_env_file=None))
    monkeypatch.setattr(health, "redis_ready", AsyncMock(return_value=True))
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200
        response = client.get("/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable", "postgres": False, "redis": True}


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://user:secret@localhost/db?sslmode=require",
        "postgresql://user:secret@db.project.supabase.co/db?sslmode=disable",
    ],
)
def test_only_secure_supabase_database_urls_are_accepted(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    monkeypatch.setenv("ADAURA_DATABASE_URL", url)
    with pytest.raises(ValidationError) as error:
        ApiSettings()
    assert "secret" not in str(error.value)


def test_persisting_graph_requires_a_configured_worker_database() -> None:
    state = {"operation_id": "e3df7884-6cae-46ed-8819-85c1742b2bac", "persist": True}
    with pytest.raises(RuntimeError, match="ADAURA_WORKER_DATABASE_URL"):
        asyncio.run(compile_smoke(None).ainvoke(state))
