"""Shared test fixtures. Clerk tokens are signed with a throwaway key generated per session."""

import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

TEST_ISSUER = "https://adaura-test.clerk.accounts.dev"
TEST_ORIGIN = "http://127.0.0.1:3000"


@dataclass(frozen=True)
class ClerkTestKeys:
    private_pem: bytes
    public_pem: str


def _generate_keys() -> ClerkTestKeys:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    public_pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    return ClerkTestKeys(private_pem, public_pem.decode())


@pytest.fixture(scope="session")
def clerk_keys() -> ClerkTestKeys:
    return _generate_keys()


@pytest.fixture(scope="session")
def other_clerk_keys() -> ClerkTestKeys:
    return _generate_keys()


MakeToken = Callable[..., str]


@pytest.fixture(scope="session")
def make_token(clerk_keys: ClerkTestKeys) -> MakeToken:
    """Build a Clerk session token v2. Pass a claim as None to omit it."""

    def build(
        *,
        sub: str = "user_A",
        org_id: str | None = "org_1",
        org_role: str | None = "owner",
        sts: str | None = "active",
        key: bytes | None = None,
        algorithm: str = "RS256",
        **overrides: Any,
    ) -> str:
        now = int(time.time())
        claims: dict[str, Any] = {
            "sub": sub,
            "sid": "sess_1",
            "iss": TEST_ISSUER,
            "azp": TEST_ORIGIN,
            "iat": now,
            "nbf": now - 5,
            "exp": now + 60,
            "v": 2,
            "sts": sts,
        }
        if org_id is not None:
            claims["o"] = {"id": org_id, "rol": org_role, "per": ""}
        claims.update(overrides)
        claims = {name: value for name, value in claims.items() if value is not None}
        signing_key: bytes | str = key if key is not None else clerk_keys.private_pem
        return jwt.encode(claims, signing_key, algorithm=algorithm)

    return build
