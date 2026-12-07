"""Request guards shared by every command route.

- ``WritableMember``: the member, refused with 403 ``read_only`` while billing has the business
  in read-only mode (DATA-AND-API billing rules). Reads never use it.
- ``rate_limited(bucket)``: 429 ``rate_limited`` with ``Retry-After`` once the member's budget
  for that bucket is spent (D20).
- ``run_idempotent``: one effect per ``Idempotency-Key``. A repeat replays the stored response;
  a different body under the same key is 409 ``idempotency_conflict``; a repeat while the
  first is running is 409 ``idempotency_in_progress``.
"""

from collections.abc import Awaitable, Callable
from typing import Annotated, Any

from fastapi import Depends, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from adaura.adapters.entitlements import EntitlementStore
from adaura.adapters.idempotency import IdempotencyStore
from adaura.adapters.rate_limit import RateLimiter
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import ApiError
from adaura.domain.idempotency import Decision, InvalidKey, request_hash, validate_key
from adaura.domain.identity.roles import Capability, can
from adaura.domain.rate_limits import LIMITS, Bucket

READ_ONLY_MESSAGE = "This business is read-only until billing is recovered."


async def writable_member(
    request: Request, member: Annotated[Member, Depends(current_member)]
) -> Member:
    store: EntitlementStore | None = getattr(request.app.state, "entitlements", None)
    if store is None:  # no database configured: every store-backed route already answers 503
        return member
    entitlement = await store.current(member)
    if not entitlement.writable:
        raise ApiError(403, "read_only", READ_ONLY_MESSAGE)
    return member


WritableMember = Annotated[Member, Depends(writable_member)]


def require(capability: Capability) -> Callable[..., Awaitable[None]]:
    """Refuse with 403 before the handler reads or writes anything."""

    async def guard(member: Annotated[Member, Depends(current_member)]) -> None:
        if not can(member.role, capability):
            raise ApiError(403, "forbidden", "Your role does not allow this.")

    guard.__name__ = f"require_{capability.value}"
    guard.capability = capability  # type: ignore[attr-defined]
    return guard


def rate_limited(bucket: Bucket) -> Callable[..., Awaitable[None]]:
    limit = LIMITS[bucket]

    async def guard(request: Request, member: Annotated[Member, Depends(current_member)]) -> None:
        limiter: RateLimiter | None = getattr(request.app.state, "rate_limiter", None)
        if limiter is None:
            return
        verdict = await limiter.check(f"{bucket.value}:{member.business_id}:{member.user_id}",
                                      limit)
        if not verdict.allowed:
            raise ApiError(
                429,
                "rate_limited",
                "Too many requests. Wait a moment and try again.",
                {"Retry-After": str(verdict.retry_after)},
            )

    guard.__name__ = f"rate_limited_{bucket.value}"
    return guard


Handler = Callable[[], Awaitable[tuple[int, Any]]]


async def run_idempotent(
    request: Request, member: Member, command: str, payload: Any, handler: Handler
) -> JSONResponse:
    """Run ``handler`` at most once per key. ``handler`` returns (status, body)."""
    store: IdempotencyStore | None = getattr(request.app.state, "idempotency", None)
    try:
        key = validate_key(request.headers.get("Idempotency-Key"))
    except InvalidKey as error:
        raise ApiError(400, "idempotency_key_required",
                       "Send a unique Idempotency-Key header with this request.") from error
    if store is None:
        status, body = await handler()
        return JSONResponse(jsonable_encoder(body), status_code=status)

    fingerprint = request_hash(command, jsonable_encoder(payload))
    started = await store.begin(member, command, key, fingerprint)
    if started.decision is Decision.REPLAY:
        return JSONResponse(started.body, status_code=started.status or 200,
                            headers={"Idempotent-Replayed": "true"})
    if started.decision is Decision.CONFLICT:
        raise ApiError(409, "idempotency_conflict",
                       "This Idempotency-Key was already used for a different request.")
    if started.decision is Decision.IN_PROGRESS or started.record_id is None:
        raise ApiError(409, "idempotency_in_progress",
                       "The same request is still being processed.", {"Retry-After": "2"})

    record_id = started.record_id
    try:
        status, body = await handler()
    except ApiError as error:
        if error.status >= 500 or error.status == 429:
            await store.abandon(member, record_id)
        else:
            # A definite refusal is the answer for this key; replay it rather than re-run.
            await store.complete(member, record_id, error.status,
                                 {"code": error.code, "message": error.message, **error.extra})
        raise
    except BaseException:
        await store.abandon(member, record_id)
        raise
    encoded = jsonable_encoder(body)
    await store.complete(member, record_id, status, encoded)
    return JSONResponse(encoded, status_code=status)


# Route-level dependency lists, e.g. ``@router.get(..., dependencies=READS)``.
READS = [Depends(rate_limited(Bucket.READ))]
WRITES = [Depends(rate_limited(Bucket.WRITE))]
DECISIONS = [Depends(rate_limited(Bucket.DECISION))]
GENERATIONS = [Depends(rate_limited(Bucket.GENERATION))]
FREE_EDITS = [Depends(rate_limited(Bucket.FREE_EDIT))]

# Capability checks, e.g. ``dependencies=WRITES + EDITORS``.
EDITORS = [Depends(require(Capability.EDIT_BRAND_AND_DRAFTS))]
OWNERS = [Depends(require(Capability.MANAGE_TEAM_ACCOUNTS_BILLING))]
APPROVERS = [Depends(require(Capability.APPROVE_PLAN_AND_CONTENT))]
