from pydantic import SecretStr

from adaura.api.dependencies.auth import identity_config
from adaura.settings import ApiSettings


def settings(**values: object) -> ApiSettings:
    return ApiSettings(_env_file=None, **values)  # type: ignore[call-arg]


def test_identity_needs_key_and_issuer() -> None:
    assert identity_config(settings()) is None
    assert identity_config(settings(clerk_jwt_key=SecretStr("pem"))) is None
    assert identity_config(settings(clerk_issuer="https://x.clerk.accounts.dev")) is None


def test_identity_config_from_settings() -> None:
    config = identity_config(
        settings(
            clerk_jwt_key=SecretStr("-----BEGIN PUBLIC KEY-----\\nabc\\n-----END PUBLIC KEY-----"),
            clerk_issuer="https://x.clerk.accounts.dev/",
            clerk_authorized_parties=["https://app.example"],
        )
    )
    assert config is not None
    assert config.public_key_pem == "-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----"
    assert config.issuer == "https://x.clerk.accounts.dev"
    assert list(config.authorized_parties) == ["https://app.example"]
