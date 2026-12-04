"""Offline verification of Clerk session tokens (v2 claims).

FastAPI never calls Clerk to authenticate a request. It checks the RS256 signature with the
instance's JWT public key, then the issuer, validity window and authorized party.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

import jwt

SessionErrorCode = Literal["session_invalid", "session_expired"]


class SessionTokenError(Exception):
    def __init__(self, code: SessionErrorCode) -> None:
        super().__init__(code)
        self.code: SessionErrorCode = code


@dataclass(frozen=True)
class VerifiedSession:
    clerk_user_id: str
    session_id: str
    clerk_org_id: str | None
    org_role: str | None
    pending: bool
    expires_at: datetime


def normalize_role(role: str | None) -> str | None:
    """Clerk tokens omit the ``org:`` prefix that webhooks and the backend API include."""
    if role is None:
        return None
    return role.removeprefix("org:")


def verify_session_token(
    token: str,
    *,
    public_key_pem: str,
    issuer: str,
    authorized_parties: Sequence[str],
    leeway_s: int = 5,
) -> VerifiedSession:
    try:
        claims: dict[str, Any] = jwt.decode(
            token,
            public_key_pem,
            algorithms=["RS256"],
            issuer=issuer,
            leeway=leeway_s,
            options={"require": ["exp", "nbf", "sub", "sid", "iss"]},
        )
    except jwt.ExpiredSignatureError as error:
        raise SessionTokenError("session_expired") from error
    except jwt.PyJWTError as error:
        raise SessionTokenError("session_invalid") from error

    azp = claims.get("azp")
    if azp is not None and azp not in authorized_parties:
        raise SessionTokenError("session_invalid")

    pending = claims.get("sts") == "pending"
    organization = claims.get("o")
    org_id: str | None = None
    org_role: str | None = None
    if not pending and isinstance(organization, dict):
        org_id = organization.get("id") or None
        org_role = normalize_role(organization.get("rol")) if org_id else None

    return VerifiedSession(
        clerk_user_id=str(claims["sub"]),
        session_id=str(claims["sid"]),
        clerk_org_id=org_id,
        org_role=org_role,
        pending=pending,
        expires_at=datetime.fromtimestamp(int(claims["exp"]), tz=UTC),
    )
