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


RESEND = {"email_provider": "resend", "resend_api_key": "re_x",
          "email_from": "AdAura <notifications@updates.adaura.test>",
          "web_url": "https://app.adaura.test"}


def test_email_is_off_unless_it_is_chosen() -> None:
    assert worker().email_provider == "off"
    assert worker(environment="mvp", **WORKER).email_provider == "off"


@pytest.mark.parametrize("missing", ["resend_api_key", "email_from", "web_url"])
def test_a_deployed_worker_sending_email_needs_its_key_and_sender(missing: str) -> None:
    assert worker(environment="mvp", **WORKER, **RESEND)
    values = {key: value for key, value in RESEND.items() if key != missing}
    with pytest.raises(ValidationError, match=f"ADAURA_{missing.upper()}"):
        worker(environment="mvp", **WORKER, **values)
    # Terraform's placeholder for a secret nobody has set yet counts as missing.
    with pytest.raises(ValidationError, match=f"ADAURA_{missing.upper()}"):
        worker(environment="mvp", **WORKER, **values, **{missing: "unset"})


def test_production_needs_a_postal_address_to_send_email() -> None:
    with pytest.raises(ValidationError, match="ADAURA_EMAIL_POSTAL_ADDRESS"):
        worker(environment="production", **WORKER, **RESEND)


@pytest.mark.parametrize("url", ["http://app.adaura.test", "https://app.adaura.test/",
                                 "https://app.adaura.test/x?y=1", "app.adaura.test"])
def test_the_web_address_in_emails_is_a_plain_https_origin(url: str) -> None:
    with pytest.raises(ValidationError, match="web_url"):
        worker(web_url=url)


def test_production_refuses_fixture_email() -> None:
    assert worker(environment="mvp", email_provider="fixture", **WORKER)
    with pytest.raises(ValidationError, match="fixture"):
        worker(environment="production", email_provider="fixture", **WORKER)


@pytest.mark.parametrize("sender", ["notifications", "a@x.test\nBcc: b@x.test", "AdAura <>"])
def test_the_sender_is_one_address_with_an_optional_name(sender: str) -> None:
    assert worker(email_from="hello@updates.adaura.test").email_from
    with pytest.raises(ValidationError, match="email_from"):
        worker(email_from=sender)
