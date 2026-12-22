"""Deployed environments refuse to start half-configured (D45, docs/agent/DEPLOYMENT.md)."""

import pytest
from pydantic import ValidationError

from adaura.settings import ApiSettings, WorkerSettings

DATABASE = "postgresql://role.ref:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require"
SHARED = {
    "redis_url": "redis://:pw@10.20.1.4:6379/0",
    "supabase_url": "https://ref.supabase.co",
    "supabase_secret_key": "sb_secret_x",
}
API = {**SHARED, "database_url": DATABASE, "clerk_jwt_key": "pem", "clerk_issuer": "https://x.clerk.dev"}
WORKER = {**SHARED, "worker_database_url": DATABASE}


def api(**values: object) -> ApiSettings:
    return ApiSettings(_env_file=None, **values)  # type: ignore[call-arg]


def worker(**values: object) -> WorkerSettings:
    return WorkerSettings(_env_file=None, **values)  # type: ignore[call-arg]


def test_a_local_run_needs_nothing() -> None:
    assert api().environment == "local"
    assert worker().environment == "local"


def test_a_deployed_api_names_every_missing_setting() -> None:
    with pytest.raises(ValidationError) as error:
        api(environment="mvp", database_url=DATABASE)
    text = str(error.value)
    for name in ("ADAURA_REDIS_URL", "ADAURA_CLERK_JWT_KEY", "ADAURA_CLERK_ISSUER",
                 "ADAURA_SUPABASE_URL", "ADAURA_SUPABASE_SECRET_KEY"):
        assert name in text
    assert "ADAURA_DATABASE_URL" not in text


def test_the_default_redis_address_does_not_count_as_configured() -> None:
    values = {k: v for k, v in API.items() if k != "redis_url"}
    with pytest.raises(ValidationError, match="ADAURA_REDIS_URL"):
        api(environment="mvp", **values)


def test_a_complete_deployed_api_starts() -> None:
    assert api(environment="mvp", **API).environment == "mvp"


def test_a_deployed_worker_needs_its_database_and_a_gemini_key_only_for_gemini() -> None:
    with pytest.raises(ValidationError, match="ADAURA_WORKER_DATABASE_URL"):
        worker(environment="mvp", **SHARED)
    assert worker(environment="mvp", ai_provider="fixture", **WORKER).environment == "mvp"
    with pytest.raises(ValidationError, match="ADAURA_GEMINI_API_KEY"):
        worker(environment="mvp", text_provider="gemini", **WORKER)
    assert worker(environment="mvp", text_provider="gemini", gemini_api_key="k", **WORKER)


def test_production_refuses_fixture_answers() -> None:
    assert worker(environment="mvp", image_provider="fixture", **WORKER)
    with pytest.raises(ValidationError, match="fixture"):
        worker(environment="production", image_provider="fixture", **WORKER)
    with pytest.raises(ValidationError, match="fixture"):
        api(environment="production", ai_provider="fixture", **API)


def test_the_event_stream_length_is_a_bounded_setting() -> None:
    assert api().stream_max_seconds == 900
    assert api(stream_max_seconds=120).stream_max_seconds == 120
    for wrong in (10, 7200):
        with pytest.raises(ValidationError):
            api(stream_max_seconds=wrong)


def test_the_key_vault_placeholder_counts_as_not_set(monkeypatch: pytest.MonkeyPatch) -> None:
    # Terraform creates every Key Vault secret as "unset" until the owner fills it in.
    for name, value in {**API, "clerk_secret_key": "unset", "supabase_secret_key": "unset"}.items():
        monkeypatch.setenv(f"ADAURA_{name.upper()}", value)
    monkeypatch.setenv("ADAURA_ENVIRONMENT", "mvp")
    with pytest.raises(ValidationError, match="ADAURA_SUPABASE_SECRET_KEY"):
        api()
    monkeypatch.setenv("ADAURA_SUPABASE_SECRET_KEY", "sb_secret_x")
    assert api().clerk_secret_key is None


def test_only_a_paddle_sandbox_key_is_accepted() -> None:
    assert api(paddle_api_key="pdl_sdbx_apikey_01x").paddle_api_key is not None
    assert worker(paddle_api_key="unset").paddle_api_key is None  # the Key Vault placeholder
    for live in ("pdl_live_apikey_01x", "0123456789abcdef"):
        with pytest.raises(ValidationError, match="sandbox"):
            worker(paddle_api_key=live)
