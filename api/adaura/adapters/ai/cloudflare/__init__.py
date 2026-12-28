"""Pictures from Cloudflare Workers AI. DEVELOPMENT ONLY (D58): free models used until the
paid provider is switched on. Production refuses them (``domain/ai_models.py``).

This folder holds everything about Cloudflare: the connection, its settings and its tests. It is
built so that it can be thrown away. To remove it:

1. Set the ``ADAURA_AI_*`` lines that name a ``cloudflare:`` model to another one.
2. Delete this folder.
3. Delete the ``CLOUDFLARE`` lines in ``domain/ai_models.py`` (the provider and its models) and
   in ``adapters/ai/image.py`` (the import and the branch in ``make_image_model``).
4. Delete its lines in ``.env.example``.

What must stay true, so that this works:

* Nothing else in AdAura knows Cloudflare. ``tests/test_removable.py`` fails if it does.
* No table, column or stored value depends on it. A stored result keeps the model's name as text.
* Tests outside this folder never use a Cloudflare model; they have a made-up provider.
"""

from pydantic import Field, SecretStr, ValidationError
from pydantic_settings import BaseSettings

from adaura.adapters.ai.cloudflare.pictures import CloudflareImageModel
from adaura.settings import Settings


class CloudflareSettings(BaseSettings):
    """Kept here and not in ``adaura/settings.py``, so that they go when the folder goes."""

    model_config = Settings.model_config
    # From the dashboard. It becomes part of an address, so its shape is checked.
    cloudflare_account_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    # A token that may use Workers AI and nothing else.
    cloudflare_api_token: SecretStr


def connect(model: str) -> CloudflareImageModel:
    """The connection to one model. Like every wrong setup, a missing or wrong setting stops
    the worker at start and is named, never shown."""
    try:
        settings = CloudflareSettings()  # type: ignore[call-arg]
    except ValidationError as error:
        names = sorted({f"ADAURA_{str(e['loc'][0]).upper()}" for e in error.errors()})
        raise ValueError(f"Cloudflare models need a valid {' and '.join(names)}.") from None
    return CloudflareImageModel(settings.cloudflare_account_id,
                                settings.cloudflare_api_token.get_secret_value(), model)


__all__ = ["CloudflareImageModel", "connect"]
