import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from time import monotonic
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from redis.asyncio import Redis

from adaura.adapters.postgres import database_pool
from adaura.api.routes.health import router as health_router
from adaura.settings import ApiSettings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = ApiSettings()
    async with AsyncExitStack() as resources:
        app.state.postgres = None
        if settings.database_url:
            pool = database_pool(settings.database_url.get_secret_value())
            app.state.postgres = await resources.enter_async_context(pool)
        redis = Redis.from_url(
            settings.redis_url.get_secret_value(), socket_connect_timeout=2, socket_timeout=2
        )
        app.state.redis = await resources.enter_async_context(redis)
        yield


app = FastAPI(title="AdAura API", version="0.1.0", lifespan=lifespan)
app.include_router(health_router)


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
