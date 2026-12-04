import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from time import monotonic
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from redis.asyncio import Redis

from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.clerk_directory import ClerkBackendDirectory
from adaura.adapters.clerk_inbox import PostgresClerkInbox
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.postgres import database_pool
from adaura.adapters.references import PostgresReferenceStore
from adaura.adapters.team import PostgresTeamStore
from adaura.adapters.tenancy import PostgresMemberStore
from adaura.api.dependencies.auth import identity_config
from adaura.api.errors import install_error_handlers
from adaura.api.routes.brand import router as brand_router
from adaura.api.routes.health import router as health_router
from adaura.api.routes.identity import router as identity_router
from adaura.api.routes.jobs import router as jobs_router
from adaura.api.routes.references import router as references_router
from adaura.api.routes.webhooks import router as webhooks_router
from adaura.settings import ApiSettings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = ApiSettings()
    async with AsyncExitStack() as resources:
        app.state.postgres = None
        app.state.members = None
        app.state.clerk_inbox = None
        app.state.team = None
        app.state.brand = None
        app.state.references = None
        app.state.jobs = None
        if settings.database_url:
            pool = database_pool(settings.database_url.get_secret_value())
            app.state.postgres = await resources.enter_async_context(pool)
            app.state.members = PostgresMemberStore(app.state.postgres)
            app.state.clerk_inbox = PostgresClerkInbox(app.state.postgres)
            app.state.team = PostgresTeamStore(app.state.postgres)
            app.state.brand = PostgresBrandStore(app.state.postgres)
            app.state.references = PostgresReferenceStore(app.state.postgres)
            app.state.jobs = PostgresJobStore(app.state.postgres)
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
        redis = Redis.from_url(
            settings.redis_url.get_secret_value(), socket_connect_timeout=2, socket_timeout=2
        )
        app.state.redis = await resources.enter_async_context(redis)
        yield


app = FastAPI(title="AdAura API", version="0.1.0", lifespan=lifespan)
install_error_handlers(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ApiSettings().clerk_authorized_parties,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "Last-Event-ID"],
    expose_headers=["X-Request-ID", "Retry-After"],
)
app.include_router(health_router)
app.include_router(identity_router)
app.include_router(brand_router)
app.include_router(references_router)
app.include_router(jobs_router)
app.include_router(webhooks_router)


@app.middleware("http")
async def log_request(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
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
        logging.getLogger("uvicorn.error").info(
            json.dumps(
                {
                    "event": "http_request",
                    "request_id": request_id,
                    "method": request.method,
                    "route": getattr(request.scope.get("route"), "path", None),
                    "status": status_code,
                    "duration_ms": round((monotonic() - started) * 1000),
                }
            )
        )
