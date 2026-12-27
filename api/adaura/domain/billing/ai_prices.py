"""What an AI call is estimated to cost AdAura (D37). Pure: no I/O.

The published prices stand in the model list (``domain/ai_models.py``), in millionths of a US
dollar. Every usage row records the version of the list it was priced with, so a later price
change never rewrites history. The numbers feed the daily spend caps and, later, the credit
rates; they are estimates, not the provider's invoice.
"""

from adaura.domain.ai_models import MODELS, PRICES_READ_ON, ModelPrice

PRICE_TABLE_VERSION = PRICES_READ_ON
PRICES: dict[str, ModelPrice] = {model.name: model.price for model in MODELS}

_MILLION = 1_000_000

# Only a listed model can be configured. Any other name is still priced at the dearest known
# rate for each part, so it can never slip under the caps.
DEAREST = ModelPrice(
    max(price.input_per_million for price in PRICES.values()),
    max(price.output_per_million for price in PRICES.values()),
    max(price.per_image for price in PRICES.values()),
)
FREE = ModelPrice(0, 0, 0)
_FIXTURE_PREFIX = "fixture-"


def price_of(model: str) -> ModelPrice:
    if model.startswith(_FIXTURE_PREFIX):
        return FREE
    return PRICES.get(model, DEAREST)


def _ceil_div(amount: int, divisor: int) -> int:
    return -(-amount // divisor)


def estimate_usd_micros(model: str, *, input_tokens: int, output_tokens: int,
                        image_count: int) -> int:
    """Rounded up, so many small calls cannot add up to an estimate of zero."""
    if input_tokens < 0 or output_tokens < 0 or image_count < 0:
        raise ValueError("usage cannot be negative")
    price = price_of(model)
    tokens = input_tokens * price.input_per_million + output_tokens * price.output_per_million
    return _ceil_div(tokens, _MILLION) + image_count * price.per_image
