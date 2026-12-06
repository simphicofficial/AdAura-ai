import base64
import hashlib
import hmac
import json
import time

import pytest

from adaura.adapters.clerk_tokens import SessionTokenError, verify_session_token
from tests.conftest import TEST_ISSUER, TEST_ORIGIN, ClerkTestKeys, MakeToken


def verify(token: str, keys: ClerkTestKeys, **options: object):  # type: ignore[no-untyped-def]
    return verify_session_token(
        token,
        public_key_pem=keys.public_pem,
        issuer=TEST_ISSUER,
        authorized_parties=[TEST_ORIGIN],
        **options,  # type: ignore[arg-type]
    )


def test_valid_token_returns_session(make_token: MakeToken, clerk_keys: ClerkTestKeys) -> None:
    session = verify(make_token(), clerk_keys)
    assert session.clerk_user_id == "user_A"
    assert session.session_id == "sess_1"
    assert session.clerk_org_id == "org_1"
    assert session.org_role == "owner"
    assert session.pending is False


def test_prefixed_role_is_normalized(make_token: MakeToken, clerk_keys: ClerkTestKeys) -> None:
    assert verify(make_token(org_role="org:editor"), clerk_keys).org_role == "editor"


def test_personal_session_has_no_org(make_token: MakeToken, clerk_keys: ClerkTestKeys) -> None:
    session = verify(make_token(org_id=None), clerk_keys)
    assert session.clerk_org_id is None
    assert session.org_role is None


def test_pending_session_has_no_org(make_token: MakeToken, clerk_keys: ClerkTestKeys) -> None:
    session = verify(make_token(sts="pending"), clerk_keys)
    assert session.pending is True
    assert session.clerk_org_id is None
    assert session.org_role is None


def test_missing_azp_is_accepted(make_token: MakeToken, clerk_keys: ClerkTestKeys) -> None:
    assert verify(make_token(azp=None), clerk_keys).clerk_user_id == "user_A"


def test_expired_token_raises_session_expired(
    make_token: MakeToken, clerk_keys: ClerkTestKeys
) -> None:
    token = make_token(exp=int(time.time()) - 60)
    with pytest.raises(SessionTokenError) as error:
        verify(token, clerk_keys)
    assert error.value.code == "session_expired"


@pytest.mark.parametrize(
    "overrides",
    [
        # Evaluated when tests are collected, so it must stay in the future for the whole run.
        {"nbf": int(time.time()) + 86_400},
        {"iss": "https://someone-else.clerk.accounts.dev"},
        {"azp": "https://evil.example"},
        {"sid": None},
    ],
    ids=["not_yet_valid", "wrong_issuer", "unlisted_azp", "missing_sid"],
)
def test_invalid_claims_rejected(
    make_token: MakeToken, clerk_keys: ClerkTestKeys, overrides: dict[str, object]
) -> None:
    with pytest.raises(SessionTokenError) as error:
        verify(make_token(**overrides), clerk_keys)
    assert error.value.code == "session_invalid"


def test_tampered_signature_rejected(
    make_token: MakeToken, clerk_keys: ClerkTestKeys, other_clerk_keys: ClerkTestKeys
) -> None:
    token = make_token(key=other_clerk_keys.private_pem)
    with pytest.raises(SessionTokenError) as error:
        verify(token, clerk_keys)
    assert error.value.code == "session_invalid"


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def test_hs256_alg_rejected(make_token: MakeToken, clerk_keys: ClerkTestKeys) -> None:
    # Algorithm confusion: an attacker signs with HMAC using the public key as the secret.
    # PyJWT refuses to create this, so the token is assembled by hand.
    _, payload, _ = make_token().split(".")
    header = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    signing_input = f"{header}.{payload}".encode()
    signature = hmac.new(clerk_keys.public_pem.encode(), signing_input, hashlib.sha256).digest()
    token = f"{header}.{payload}.{b64url(signature)}"
    with pytest.raises(SessionTokenError) as error:
        verify(token, clerk_keys)
    assert error.value.code == "session_invalid"


def test_garbage_token_rejected(clerk_keys: ClerkTestKeys) -> None:
    with pytest.raises(SessionTokenError) as error:
        verify("not-a-jwt", clerk_keys)
    assert error.value.code == "session_invalid"
