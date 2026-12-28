"""Stable error envelope: {"code", "message", "request_id"} on every handled failure."""

from collections.abc import Mapping
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from starlette.requests import ClientDisconnect

from adaura.domain.billing.credits import (
    BillingError,
    InsufficientCredits,
    NoCapacity,
    ReadOnly,
    UnpricedOperation,
)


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


async def handle_client_disconnect(request: Request, error: Exception) -> Response:
    """The caller hung up before its body was read, mostly a webhook sent while the API was
    waking up. Nothing was saved and nobody reads this answer; the status keeps it out of the
    server errors in the request log, and says "not received" to anything in between."""
    return Response(status_code=CLIENT_CLOSED_REQUEST)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, handle_api_error)
    app.add_exception_handler(BillingError, handle_billing_error)
    app.add_exception_handler(RequestValidationError, handle_validation_error)
    app.add_exception_handler(ClientDisconnect, handle_client_disconnect)
