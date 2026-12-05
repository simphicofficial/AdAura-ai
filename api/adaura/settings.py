from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import parse_qs, urlsplit

from pydantic import AfterValidator, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


def validate_database_url(value: SecretStr) -> SecretStr:
    """Require an encrypted connection to a Supabase Cloud database or pooler."""
    url = urlsplit(value.get_secret_value())
    host = url.hostname or ""
    if url.scheme not in {"postgres", "postgresql"} or not (
        host.endswith(".pooler.supabase.com")
        or (host.startswith("db.") and host.endswith(".supabase.co"))
    ):
        raise ValueError("Use the database connection URI for your Supabase Cloud project.")
    if parse_qs(url.query).get("sslmode") not in (["require"], ["verify-ca"], ["verify-full"]):
        raise ValueError("The Supabase connection needs an explicit TLS sslmode.")
    return value


CloudDatabaseUrl = Annotated[SecretStr, AfterValidator(validate_database_url)]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        env_prefix="ADAURA_",
        env_ignore_empty=True,
        hide_input_in_errors=True,
        extra="ignore",
    )
    redis_url: SecretStr = SecretStr("redis://127.0.0.1:6379/0")
    # Namespaces queue streams, SSE wakeup channels and rate-limit keys. Tests use their own.
    queue_prefix: str = Field(default="adaura", pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    # OpenTelemetry export: none (default), console, or otlp once a collector exists.
    telemetry: Literal["none", "console", "otlp"] = "none"


class ApiSettings(Settings):
    database_url: CloudDatabaseUrl | None = None
    # Clerk development or production instance. The JWT key is the PEM public key from
    # Dashboard > API keys; the issuer is the instance's Frontend API URL.
    clerk_jwt_key: SecretStr | None = None
    clerk_issuer: str | None = None
    clerk_authorized_parties: list[str] = ["http://127.0.0.1:3000", "http://localhost:3000"]
    clerk_secret_key: SecretStr | None = None
    clerk_webhook_secret: SecretStr | None = None
    # Optional cache Redis for rate limits (may evict). Falls back to ADAURA_REDIS_URL.
    cache_redis_url: SecretStr | None = None


class WorkerSettings(Settings):
    worker_database_url: CloudDatabaseUrl | None = None
    # Planner (D17). "off" fails planning jobs with a clear message; "fixture" drafts plans
    # deterministically for local runs and tests; "gemini" calls the Gemini API with the key.
    ai_provider: Literal["off", "fixture", "gemini"] = "off"
    gemini_api_key: SecretStr | None = None
    gemini_text_model: str = Field(default="gemini-2.5-flash", pattern=r"^[a-z0-9.\-]{1,80}$")
