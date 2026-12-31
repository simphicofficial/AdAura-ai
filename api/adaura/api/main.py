import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from time import monotonic
from uuid import uuid4

from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from redis.asyncio import Redis

from adaura.adapters.assets import PostgresAssetStore
from adaura.adapters.billing_accounts import PostgresBillingStore
from adaura.adapters.billing_events import PostgresPaddleInbox
from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.clerk_directory import ClerkBackendDirectory
from adaura.adapters.clerk_inbox import PostgresClerkInbox
from adaura.adapters.email_deliveries import PostgresEmailStore
from adaura.adapters.entitlements import PostgresEntitlementStore
from adaura.adapters.events import PostgresEventStore
from adaura.adapters.fittings import PostgresFittingStore
from adaura.adapters.generations import PostgresGenerationStore
from adaura.adapters.idempotency import PostgresIdempotencyStore
from adaura.adapters.invitations import PostgresInvitationStore
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.logging import configure_logging
from adaura.adapters.models import PostgresModelStore
from adaura.adapters.notifications import PostgresNotificationStore
from adaura.adapters.occasions import PostgresOccasionStore
from adaura.adapters.paddle import PaddleHttp
from adaura.adapters.planning import PostgresPlanStore
from adaura.adapters.postgres import database_pool
from adaura.adapters.quotes import QuoteStore
from adaura.adapters.rate_limit import RedisRateLimiter, RedisStreamSlots
from adaura.adapters.references import PostgresReferenceStore
from adaura.adapters.review_store import PostgresReviewStore
from adaura.adapters.selections import PostgresSelectionStore
from adaura.adapters.storage import UnavailableStorage, make_storage
from adaura.adapters.studio import PostgresStudioStore
from adaura.adapters.team import PostgresTeamStore
from adaura.adapters.telemetry import configure_telemetry, instrument_app
from adaura.adapters.tenancy import PostgresMemberStore
from adaura.adapters.workspace import PostgresWorkspaceStore
from adaura.api.dependencies.auth import identity_config
from adaura.api.errors import install_error_handlers
from adaura.api.routes.assets import router as assets_router
from adaura.api.routes.billing import router as billing_router
from adaura.api.routes.brand import router as brand_router
from adaura.api.routes.campaigns import router as campaigns_router
from adaura.api.routes.email import router as email_router
from adaura.api.routes.events import StreamConfig
from adaura.api.routes.events import router as events_router
from adaura.api.routes.fittings import router as fittings_router
from adaura.api.routes.generations import router as generations_router
from adaura.api.routes.health import router as health_router
from adaura.api.routes.identity import router as identity_router
from adaura.api.routes.jobs import router as jobs_router
from adaura.api.routes.models import router as models_router
from adaura.api.routes.occasions import router as occasions_router
from adaura.api.routes.planning import router as planning_router
from adaura.api.routes.references import router as references_router
from adaura.api.routes.reviews import router as reviews_router
from adaura.api.routes.studio import router as studio_router
from adaura.api.routes.webhooks import router as webhooks_router
from adaura.api.routes.workspace import router as workspace_router
from adaura.settings import ApiSettings


@asynccontextmanager
async def lifespan(app: FastAPI, configured: ApiSettings | None = None) -> AsyncIterator[None]:
    settings = configured or ApiSettings()
    async with AsyncExitStack() as resources:
        app.state.postgres = None
        app.state.members = None
        app.state.clerk_inbox = None
        app.state.team = None
        app.state.workspace = None
        app.state.brand = None
        app.state.campaigns = None
        app.state.occasions = None
        app.state.plans = None
        app.state.references = None
        app.state.jobs = None
        app.state.entitlements = None
        app.state.idempotency = None
        app.state.invitations = None
        app.state.notifications = None
        app.state.events = None
        app.state.assets = None
        app.state.models = None
        app.state.fittings = None
        app.state.generations = None
        app.state.studio = None
        app.state.reviews = None
        app.state.selections = None
        app.state.quotes = None
        app.state.billing = None
        app.state.paddle_inbox = None
        app.state.paddle = None
        app.state.emails = None
        app.state.email_on = settings.email_provider != "off"
        # A paid generation is refused before any credit is held when the daily caps are
        # reached or the model of that work is off. Both come from settings, never the request.
        app.state.ai_caps = settings.ai_caps
        app.state.ai_jobs_on = settings.ai_jobs_on
        if settings.database_url:
            size = settings.database_pool_size
            pool = database_pool(settings.database_url.get_secret_value(), size, keep_open=size)
            app.state.postgres = await resources.enter_async_context(pool)
            app.state.members = PostgresMemberStore(app.state.postgres)
            app.state.clerk_inbox = PostgresClerkInbox(app.state.postgres)
            app.state.team = PostgresTeamStore(app.state.postgres)
            app.state.workspace = PostgresWorkspaceStore(app.state.postgres)
            app.state.brand = PostgresBrandStore(app.state.postgres)
            app.state.campaigns = PostgresCampaignStore(app.state.postgres)
            app.state.occasions = PostgresOccasionStore(app.state.postgres)
            app.state.plans = PostgresPlanStore(app.state.postgres)
            app.state.references = PostgresReferenceStore(app.state.postgres)
            app.state.jobs = PostgresJobStore(app.state.postgres)
            app.state.entitlements = PostgresEntitlementStore(app.state.postgres)
            app.state.idempotency = PostgresIdempotencyStore(app.state.postgres)
            app.state.invitations = PostgresInvitationStore(app.state.postgres)
            app.state.notifications = PostgresNotificationStore(app.state.postgres)
            app.state.events = PostgresEventStore(app.state.postgres)
            app.state.models = PostgresModelStore(app.state.postgres)
            app.state.fittings = PostgresFittingStore(app.state.postgres)
            app.state.generations = PostgresGenerationStore(app.state.postgres)
            app.state.studio = PostgresStudioStore(app.state.postgres)
            app.state.reviews = PostgresReviewStore(app.state.postgres)
            app.state.selections = PostgresSelectionStore(app.state.postgres)
            app.state.quotes = QuoteStore(app.state.postgres)
            app.state.billing = PostgresBillingStore(app.state.postgres)
            app.state.paddle_inbox = PostgresPaddleInbox(app.state.postgres)
            app.state.emails = PostgresEmailStore(app.state.postgres)
            key = settings.supabase_secret_key
            storage = make_storage(settings.supabase_url,
                                   key.get_secret_value() if key else None,
                                   settings.storage_bucket)
            if storage is not None:
                resources.push_async_callback(storage.aclose)
            # Without storage settings the upload and view routes answer 503; creative
            # inputs, which only read and write rows, keep working.
            app.state.assets = PostgresAssetStore(app.state.postgres,
                                                  storage or UnavailableStorage())
        app.state.identity = identity_config(settings)
        app.state.clerk_directory = (
            ClerkBackendDirectory(settings.clerk_secret_key.get_secret_value())
            if settings.clerk_secret_key
            else None
        )
        app.state.clerk_webhook_secret = (
            settings.clerk_webhook_secret.get_secret_value()
            if settings.clerk_webhook_secret
            else None
        )
        app.state.paddle_webhook_secret = (
            settings.paddle_webhook_secret.get_secret_value()
            if settings.paddle_webhook_secret
            else None
        )
        app.state.resend_webhook_secret = (
            settings.resend_webhook_secret.get_secret_value()
            if settings.resend_webhook_secret
            else None
        )
        if settings.paddle_api_key:
            paddle = PaddleHttp(settings.paddle_api_key.get_secret_value())
            resources.push_async_callback(paddle.aclose)
            app.state.paddle = paddle
        redis = Redis.from_url(
            settings.redis_url.get_secret_value(), socket_connect_timeout=2, socket_timeout=2
        )
        app.state.redis = await resources.enter_async_context(redis)
        cache = app.state.redis
        if settings.cache_redis_url:
            cache = await resources.enter_async_context(
                Redis.from_url(
                    settings.cache_redis_url.get_secret_value(),
                    socket_connect_timeout=1,
                    socket_timeout=1,
                )
            )
        app.state.rate_limiter = RedisRateLimiter(cache, settings.queue_prefix)
        app.state.stream_config = StreamConfig(prefix=settings.queue_prefix,
                                               max_seconds=float(settings.stream_max_seconds))
        app.state.stream_slots = RedisStreamSlots(
            cache, settings.queue_prefix, int(app.state.stream_config.max_seconds) + 60
        )
        yield


# Photos go straight to storage, so a request holds only text; a webhook is the largest. Without
# a limit, one anonymous request could use up the memory of the only API instance.
MAX_BODY_BYTES = 1024 * 1024

ROUTERS: tuple[APIRouter, ...] = (
    health_router, identity_router, brand_router, campaigns_router, occasions_router,
    planning_router,
    references_router, assets_router, models_router, fittings_router, generations_router,
    studio_router, reviews_router,
    billing_router,
    jobs_router, webhooks_router, workspace_router, email_router, events_router,
)


def create_app(settings: ApiSettings | None = None) -> FastAPI:
    """Build the API. ``settings`` fixes configuration for tests and tools; when omitted the
    lifespan reads the environment at startup."""
    base = settings or ApiSettings()
    configure_logging("adaura-api")
    configure_telemetry("adaura-api", base.telemetry)

    @asynccontextmanager
    async def run(app: FastAPI) -> AsyncIterator[None]:
        async with lifespan(app, settings):
            yield

    app = FastAPI(
        title="AdAura API",
        version="0.1.0",
        lifespan=run,
        max_body_size=MAX_BODY_BYTES,
        # Stable operation IDs: the handler name, unique across the API (checked in tests).
        generate_unique_id_function=lambda route: route.name,
    )
    install_error_handlers(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=base.clerk_authorized_parties,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "Last-Event-ID"],
        expose_headers=["X-Request-ID", "Retry-After", "Idempotent-Replayed"],
    )
    for router in ROUTERS:
        app.include_router(router)
    app.middleware("http")(security_headers)
    app.middleware("http")(log_request)
    instrument_app(app)
    return app


access_log = logging.getLogger("adaura.http")

API_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
}


async def security_headers(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """Hardening headers on every API response. Authenticated data is never cacheable."""
    response = await call_next(request)
    if request.url.path.startswith(("/docs", "/redoc")):
        return response
    for name, value in API_HEADERS.items():
        response.headers.setdefault(name, value)
    if request.url.path.startswith("/v1/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


async def log_request(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """One structured line per request. Path parameters are logged as the route template, so
    IDs and query strings never reach the log."""
    started = monotonic()
    request_id = str(uuid4())
    request.state.request_id = request_id
    status_code = 500
    try:
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        status_code = response.status_code
        return response
    finally:
        access_log.info(
            "http_request",
            extra={
                "request_id": request_id,
                "method": request.method,
                "route": getattr(request.scope.get("route"), "path", None),
                "status": status_code,
                "duration_ms": round((monotonic() - started) * 1000),
            },
        )


app = create_app()
