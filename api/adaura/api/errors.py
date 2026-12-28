"""Stable error envelope: {"code", "message", "request_id"} on every handled failure."""

import logging
from collections.abc import Awaitable, Callable, Mapping
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from psycopg import OperationalError
from psycopg_pool import PoolTimeout
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect

from adaura.domain.billing.credits import (
    BillingError,
    InsufficientCredits,
    NoCapacity,
    ReadOnly,
    UnpricedOperation,
)

logger = logging.getLogger("adaura.api")

# What web servers log when the caller hung up first. It is not in the HTTP standard.
CLIENT_CLOSED_REQUEST = 499


class ApiError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        headers: Mapping[str, str] | None = None,
        extra: Mapping[str, Any] | None = None,
    ) -> None:
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message
        self.headers = dict(headers or {})
        # Optional machine-readable detail merged into the body, such as field_errors.
        self.extra = dict(extra or {})


def request_id_of(request: Request) -> str:
    request_id = getattr(request.state, "request_id", None)
    if request_id is None:
        request_id = str(uuid4())
        request.state.request_id = request_id
    return str(request_id)


async def handle_api_error(request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, ApiError)
    return JSONResponse(
        status_code=error.status,
        content={
            "code": error.code,
            "message": error.message,
            "request_id": request_id_of(request),
            **error.extra,
        },
        headers=error.headers,
    )


def field_errors_of(error: RequestValidationError) -> dict[str, str]:
    """Map each failed input to its field path, dropping the transport location prefix."""
    found: dict[str, str] = {}
    for item in error.errors():
        location = [str(part) for part in item["loc"] if part not in ("body", "query", "path")]
        found.setdefault(".".join(location) or "request", str(item["msg"]))
    return found


async def handle_validation_error(request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, RequestValidationError)
    body: dict[str, Any] = {
        "code": "invalid_input",
        "message": "Check the highlighted fields and try again.",
        "request_id": request_id_of(request),
        "field_errors": field_errors_of(error),
    }
    return JSONResponse(status_code=422, content=body)


BILLING_ERRORS: dict[type[BillingError], tuple[int, str]] = {
    ReadOnly: (403, "This business is read-only until billing is recovered."),
    InsufficientCredits: (402, "There are not enough credits for this. Add credits to continue."),
    NoCapacity: (409, "Your plan has no free slot for this. Free one or change plan."),
    UnpricedOperation: (409, "This action is not available right now."),
}


async def handle_billing_error(request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, BillingError)
    status, message = BILLING_ERRORS.get(type(error), (409, "Billing does not allow this."))
    return await handle_api_error(request, ApiError(status, error.code, message))


async def handle_database_unavailable(request: Request, error: Exception) -> JSONResponse:
    """No free connection, a lost one, or a statement that took too long. All of them pass."""
    logger.warning("database_unavailable error=%s", type(error).__name__)
    return await handle_api_error(request, ApiError(
        503, "temporarily_unavailable", "AdAura is busy right now. Try again in a moment.",
        {"Retry-After": "2"}))


async def handle_unexpected_error(request: Request, error: Exception) -> JSONResponse:
    """The answer to a fault of ours. Only the log holds what it was."""
    logger.error("unexpected_error", exc_info=error)
    return await handle_api_error(request, ApiError(
        500, "unexpected_error", "Something went wrong. Try again in a moment."))


HTTP_ERRORS: dict[int, tuple[str, str]] = {
    404: ("not_found", "That is no longer available."),
    405: ("method_not_allowed", "That is not possible here."),
    413: ("too_large", "That is too large to send. Shorten it and try again."),
}


async def handle_http_error(request: Request, error: Exception) -> JSONResponse:
    """Refusals of the framework itself, in the same shape as ours."""
    assert isinstance(error, HTTPException)
    code, message = HTTP_ERRORS.get(
        error.status_code, ("invalid_request", "Check the values sent with this request."))
    return await handle_api_error(
        request, ApiError(error.status_code, code, message, error.headers))


async def handle_client_disconnect(request: Request, error: Exception) -> Response:
    """The caller hung up before its body was read, mostly a webhook sent while the API was
    waking up. Nothing was saved and nobody reads this answer; the status keeps it out of the
    server errors in the request log, and says "not received" to anything in between."""
    return Response(status_code=CLIENT_CLOSED_REQUEST)


async def answer_unexpected_errors(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """The framework answers an unknown error outside every other middleware, so its answer would
    lack the headers a browser needs to show the message. Install this one innermost."""
    try:
        return await call_next(request)
    except Exception as error:  # noqa: BLE001 -- the last stop for any fault of a route
        return await handle_unexpected_error(request, error)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, handle_api_error)
    app.add_exception_handler(BillingError, handle_billing_error)
    app.add_exception_handler(RequestValidationError, handle_validation_error)
    app.add_exception_handler(ClientDisconnect, handle_client_disconnect)
    app.add_exception_handler(HTTPException, handle_http_error)
    app.add_exception_handler(PoolTimeout, handle_database_unavailable)
    app.add_exception_handler(OperationalError, handle_database_unavailable)
    app.middleware("http")(answer_unexpected_errors)
