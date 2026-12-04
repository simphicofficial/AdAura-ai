"""Resolve the verified Clerk session into an AdAura business member (FR-002 to FR-005).

Order: bearer token, signature and claims, active organization, role claim, local
membership. A missing local membership is reconciled once from Clerk, which covers a
webhook that has not arrived yet.
"""

import logging
from collections.abc import Sequence
from dataclasses import dataclass, replace

from fastapi import Request

from adaura.adapters.clerk_directory import ClerkDirectory, ClerkDirectoryError
from adaura.adapters.clerk_tokens import SessionTokenError, verify_session_token
from adaura.adapters.tenancy import Member, MemberStore
from adaura.api.errors import ApiError
from adaura.domain.identity.roles import UnmappedRole, least_privileged, map_clerk_role
from adaura.settings import ApiSettings

logger = logging.getLogger("adaura.identity")

_RETRY_AFTER = {"Retry-After": "2"}


@dataclass(frozen=True)
class IdentityConfig:
    public_key_pem: str
    issuer: str
    authorized_parties: Sequence[str]


def identity_config(settings: ApiSettings) -> IdentityConfig | None:
    """Sign-in is enabled only when both the Clerk JWT key and issuer are configured."""
    if settings.clerk_jwt_key is None or not settings.clerk_issuer:
        return None
    # Single-line env values often carry the PEM line breaks as literal "\n".
    pem = settings.clerk_jwt_key.get_secret_value().replace("\\n", "\n")
    return IdentityConfig(
        public_key_pem=pem,
        issuer=settings.clerk_issuer.rstrip("/"),
        authorized_parties=tuple(settings.clerk_authorized_parties),
    )


def _bearer(request: Request) -> str:
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise ApiError(401, "session_required", "Sign in to continue.")
    return token.strip()


def _pending() -> ApiError:
    return ApiError(
        409,
        "membership_pending",
        "Your access to this business is still being set up. Try again shortly.",
        _RETRY_AFTER,
    )


async def current_member(request: Request) -> Member:
    config: IdentityConfig | None = getattr(request.app.state, "identity", None)
    store: MemberStore | None = getattr(request.app.state, "members", None)
    if config is None or store is None:
        raise ApiError(503, "identity_unavailable", "Sign-in is not configured for this service.")

    token = _bearer(request)
    try:
        session = verify_session_token(
            token,
            public_key_pem=config.public_key_pem,
            issuer=config.issuer,
            authorized_parties=config.authorized_parties,
        )
    except SessionTokenError as error:
        message = (
            "Your session has expired. Sign in again."
            if error.code == "session_expired"
            else "Your session is not valid. Sign in again."
        )
        raise ApiError(401, error.code, message) from error

    if session.pending or session.clerk_org_id is None:
        raise ApiError(403, "organization_required", "Choose or create a business to continue.")
    org_id = session.clerk_org_id

    try:
        claimed_role = map_clerk_role(session.org_role)
    except UnmappedRole as error:
        raise ApiError(
            403, "role_unmapped", "Your role in this business has no AdAura permissions."
        ) from error

    member = await store.resolve(session.clerk_user_id, org_id)
    if member is None:
        member = await _reconcile(request, store, session.clerk_user_id, org_id)

    if member.role is not claimed_role:
        # Either side can be stale: the token for up to its lifetime after an AdAura change,
        # the mirror until a webhook lands after a Clerk dashboard change. Grant the lower (D13).
        logger.warning(
            "role_claim_mismatch business_id=%s local=%s claim=%s",
            member.business_id,
            member.role.value,
            claimed_role.value,
        )
        member = replace(member, role=least_privileged(member.role, claimed_role))
    return member


async def _reconcile(
    request: Request, store: MemberStore, clerk_user_id: str, clerk_org_id: str
) -> Member:
    directory: ClerkDirectory | None = getattr(request.app.state, "clerk_directory", None)
    if directory is None:
        raise _pending()
    try:
        membership = await directory.get_membership(clerk_org_id, clerk_user_id)
    except ClerkDirectoryError as error:
        raise _pending() from error
    if membership is None:
        raise ApiError(403, "membership_inactive", "You are no longer a member of this business.")
    try:
        map_clerk_role(membership.role_key)
    except UnmappedRole as error:
        raise ApiError(
            403, "role_unmapped", "Your role in this business has no AdAura permissions."
        ) from error

    await store.project(membership)
    member = await store.resolve(clerk_user_id, clerk_org_id)
    if member is None:
        raise _pending()
    return member
