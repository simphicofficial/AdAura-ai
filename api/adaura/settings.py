from decimal import Decimal
from pathlib import Path
from typing import Annotated, ClassVar, Literal, Self
from urllib.parse import parse_qs, urlsplit

from pydantic import AfterValidator, BeforeValidator, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from adaura.domain.ai_models import (
    PROVIDERS,
    AiJob,
    Choice,
    problem,
    production_problem,
    read_choices,
)
from adaura.domain.billing.spend_guard import Caps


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


def validate_supabase_url(value: str) -> str:
    """The project's API origin only: the storage adapter sends the secret key there."""
    url = urlsplit(value)
    host = url.hostname or ""
    if (url.scheme != "https" or not host.endswith(".supabase.co") or url.port is not None
            or url.username or url.path not in ("", "/") or url.query or url.fragment):
        raise ValueError("Use your Supabase project URL, like https://<ref>.supabase.co.")
    return f"https://{host}"


SupabaseUrl = Annotated[str, AfterValidator(validate_supabase_url)]

# "off", "fixture" or "provider:model", one of ``ai_models.MODELS``, with its backups after it,
# separated by commas. Empty: ADAURA_AI_PROVIDER.
AiChoices = Annotated[
    tuple[Choice, ...] | None, NoDecode,
    BeforeValidator(lambda value: read_choices(value) if isinstance(value, str) else value)]
EmailProvider = Literal["off", "fixture", "resend"]
# "address@domain" or "Name <address@domain>", on one line.
EMAIL_FROM = r"^([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+|[^<>@\r\n]+ <[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>)$"
# The value Terraform gives every Key Vault secret until the owner sets it (D45).
PLACEHOLDER = "unset"
# Where the process runs (D45). ``local`` (default) needs nothing; ``mvp`` and ``production``
# refuse to start without the settings a deployed process cannot work without, and
# ``production`` also refuses fixture answers.
Environment = Literal["local", "mvp", "production"]
UsdPerDay = Annotated[Decimal, Field(ge=0, le=100_000, max_digits=12, decimal_places=6)]

# Database connections each process may hold (D32 hardening). Supabase's session pooler gives
# every client connection a real database connection, so one stack must fit the pool size with
# room for a second stack during a deploy: 13 per stack against a pool of 26.
STACK_CONNECTION_LIMIT = 13


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        env_prefix="ADAURA_",
        env_ignore_empty=True,
        hide_input_in_errors=True,
        extra="ignore",
    )
    environment: Environment = "local"
    # Settings a deployed process must be given explicitly; a default does not count.
    REQUIRED_WHEN_DEPLOYED: ClassVar[tuple[str, ...]] = (
        "redis_url", "supabase_url", "supabase_secret_key")
    redis_url: SecretStr = SecretStr("redis://127.0.0.1:6379/0")
    # Namespaces queue streams, SSE wakeup channels and rate-limit keys. Tests use their own.
    queue_prefix: str = Field(default="adaura", pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    # OpenTelemetry export: none (default), console, or otlp once a collector exists.
    telemetry: Literal["none", "console", "otlp"] = "none"
    # Private file storage (D32). The secret key bypasses every row rule in the project, so it
    # is read only by the storage adapter. Without both values the asset routes answer 503.
    supabase_url: SupabaseUrl | None = None
    supabase_secret_key: SecretStr | None = None
    storage_bucket: str = Field(default="adaura-private", pattern=r"^[a-z0-9-]{3,63}$")
    # What an AI job without its own setting does (D17). "off" refuses the work with a clear
    # message; "fixture" answers deterministically for local runs and tests.
    ai_provider: Literal["off", "fixture"] = "off"
    # The model of each AI job (D58), one field per ``AiJob``. Both apps read them: the workers
    # call the model, and the API refuses a paid request before holding credits when it is off.
    ai_plan: AiChoices = None
    ai_copy: AiChoices = None
    ai_review: AiChoices = None
    ai_fashion_model: AiChoices = None
    ai_fitting: AiChoices = None
    ai_visual: AiChoices = None
    ai_edit: AiChoices = None
    # The owner's word that Gemini's paid service is on. Production refuses Gemini without it,
    # because Google may use what the free tier is sent.
    gemini_billing_confirmed: bool = False
    # Daily AI spend caps (D40), per UTC day. Placeholders until real cost is measured.
    ai_daily_calls_per_business: int = Field(default=200, ge=0, le=1_000_000)
    ai_daily_usd_per_business: UsdPerDay = Decimal("5.00")
    ai_daily_usd_global: UsdPerDay = Decimal("50.00")
    # Paddle Billing sandbox (D52). The API creates checkouts and portal links with it; the
    # batch worker and the scheduler read subscriptions back. Only a sandbox key is accepted,
    # so no setting can make AdAura charge real money. Without it billing answers 503.
    paddle_api_key: SecretStr | None = None
    # Email service (D53). "off" sends nothing, "fixture" keeps emails in memory for local runs
    # and tests, "resend" sends through Resend. Workers send; the API only tells the
    # Notifications page whether emails go out at all.
    email_provider: EmailProvider = "off"

    def required_when_deployed(self) -> list[str]:
        return list(self.REQUIRED_WHEN_DEPLOYED)

    @model_validator(mode="after")
    def check_paddle_sandbox(self) -> Self:
        key = self.paddle_api_key
        if key is not None and not key.get_secret_value().startswith("pdl_sdbx_apikey_"):
            raise ValueError("ADAURA_PADDLE_API_KEY must be a Paddle sandbox key.")
        return self

    @model_validator(mode="before")
    @classmethod
    def drop_placeholders(cls, values: object) -> object:
        # Terraform creates every Key Vault secret as "unset" until the owner fills it in, and
        # Container Apps passes it on. Treated as absent, a missing required secret stops the
        # process at start and an optional one (Clerk's secret key) stays off.
        if isinstance(values, dict):
            return {key: value for key, value in values.items() if value != PLACEHOLDER}
        return values

    @model_validator(mode="after")
    def check_deployed(self) -> Self:
        if self.environment == "local":
            return self
        missing = [f"ADAURA_{name.upper()}" for name in self.required_when_deployed()
                   if name not in self.model_fields_set or getattr(self, name) is None]
        if missing:
            raise ValueError(f"ADAURA_ENVIRONMENT={self.environment} needs {', '.join(missing)}.")
        return self

    @model_validator(mode="after")
    def check_ai_models(self) -> Self:
        """A wrong pair stops the process at start, not a customer's work later."""
        for job in AiJob:
            for choice in self.ai_choices(job):
                wrong = problem(job, choice)
                if wrong is None and self.environment == "production":
                    wrong = production_problem(choice, self._billing_confirmed(choice))
                if wrong is not None:
                    raise ValueError(f"ADAURA_{job.setting.upper()}: {wrong}.")
        return self

    def _billing_confirmed(self, choice: Choice) -> bool:
        provider = PROVIDERS.get(choice.provider)
        return bool(provider and provider.billing_setting
                    and getattr(self, provider.billing_setting))

    def ai_choices(self, job: AiJob) -> tuple[Choice, ...]:
        """What this kind of work uses, its backups last: its own setting, or else
        ``ai_provider``."""
        own: tuple[Choice, ...] | None = getattr(self, job.setting)
        return own or read_choices(self.ai_provider)

    @property
    def ai_jobs_on(self) -> frozenset[AiJob]:
        return frozenset(job for job in AiJob if self.ai_choices(job)[0].on)

    @property
    def ai_caps(self) -> Caps:
        return Caps(
            calls_per_business=self.ai_daily_calls_per_business,
            usd_micros_per_business=int(self.ai_daily_usd_per_business * 1_000_000),
            usd_micros_global=int(self.ai_daily_usd_global * 1_000_000),
        )


class ApiSettings(Settings):
    database_url: CloudDatabaseUrl | None = None
    # Clerk development or production instance. The JWT key is the PEM public key from
    # Dashboard > API keys; the issuer is the instance's Frontend API URL.
    clerk_jwt_key: SecretStr | None = None
    clerk_issuer: str | None = None
    clerk_authorized_parties: list[str] = ["http://127.0.0.1:3000", "http://localhost:3000"]
    clerk_secret_key: SecretStr | None = None
    clerk_webhook_secret: SecretStr | None = None
    # The Paddle notification destination's secret key. Without it the webhook answers 503.
    paddle_webhook_secret: SecretStr | None = None
    # The signing secret of the Resend webhook. Without it the webhook answers 503.
    resend_webhook_secret: SecretStr | None = None
    # Optional cache Redis for rate limits (may evict). Falls back to ADAURA_REDIS_URL.
    cache_redis_url: SecretStr | None = None
    database_pool_size: int = Field(default=3, ge=1, le=10)
    # An event stream closes itself after this many seconds and the client reconnects with
    # its last event ID. It stays below the 240 s request limit
    # that Azure Container Apps documents, so the stream always ends itself, never mid-event.
    stream_max_seconds: int = Field(default=225, ge=60, le=3600)

    def required_when_deployed(self) -> list[str]:
        return [*super().required_when_deployed(), "database_url", "clerk_jwt_key",
                "clerk_issuer"]


class WorkerSettings(Settings):
    worker_database_url: CloudDatabaseUrl | None = None
    # Read only by workers.
    gemini_api_key: SecretStr | None = None
    # The sender and key of the email service (D53), read only by workers. The key is Resend's
    # "Sending access" type, which cannot read anything back.
    email_from: str | None = Field(default=None, pattern=EMAIL_FROM, max_length=320)
    resend_api_key: SecretStr | None = None
    # The web app that links in emails open, without a slash at the end.
    web_url: str | None = Field(default=None, pattern=r"^https://[A-Za-z0-9.-]+(:\d+)?$")
    # The company's postal address, printed in every email. Several countries require it for
    # emails that promote a product, so production does not send without one.
    email_postal_address: str | None = Field(default=None, min_length=8, max_length=300)
    # Connections per worker process. Only the interactive worker runs LangGraph threads, so
    # only it opens the checkpoint pool.
    interactive_pool_size: int = Field(default=3, ge=1, le=10)
    checkpoint_pool_size: int = Field(default=1, ge=1, le=4)
    publish_pool_size: int = Field(default=2, ge=1, le=10)
    batch_pool_size: int = Field(default=2, ge=1, le=10)
    scheduler_pool_size: int = Field(default=2, ge=1, le=10)
    # Image checks running at once in one worker; a decoded 40 MP image needs over 100 MB.
    image_concurrency: int = Field(default=2, ge=1, le=8)
    # Visual slots of one worker calling the image model at once.
    creative_slot_concurrency: int = Field(default=2, ge=1, le=5)

    def required_when_deployed(self) -> list[str]:
        needed = [*super().required_when_deployed(), "worker_database_url"]
        if self.email_provider == "resend":
            needed += ["resend_api_key", "email_from", "web_url"]
            if self.environment == "production":
                needed.append("email_postal_address")
        return needed

    @model_validator(mode="after")
    def check_ai_credentials(self) -> Self:
        used = {choice.provider for job in AiJob
                for choice in self.ai_choices(job)} & PROVIDERS.keys()
        missing = [f"ADAURA_{name.upper()}" for provider in sorted(used)
                   for name in PROVIDERS[provider].credentials if getattr(self, name) is None]
        if missing:
            raise ValueError(f"The chosen AI models need {', '.join(missing)}.")
        return self

    @model_validator(mode="after")
    def check_production_email(self) -> Self:
        if self.environment == "production" and self.email_provider == "fixture":
            raise ValueError("Production refuses fixture email; choose resend or off.")
        return self

    def pool_size(self, process: str) -> int:
        """Connections for ``interactive``, ``publish``, ``batch`` or ``scheduler``."""
        return int(getattr(self, f"{process}_pool_size"))


def stack_connections(api: ApiSettings, worker: WorkerSettings) -> int:
    """The most database connections one full stack can hold at once."""
    return (api.database_pool_size + worker.interactive_pool_size + worker.checkpoint_pool_size
            + worker.publish_pool_size + worker.batch_pool_size + worker.scheduler_pool_size)
