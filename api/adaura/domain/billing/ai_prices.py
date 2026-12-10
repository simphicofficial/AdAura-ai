"""What an AI call is estimated to cost AdAura (D37). Pure: no I/O.

A dated copy of the provider's published prices, in millionths of a US dollar. Every usage row
records the version of this list it was priced with, so a later price change never rewrites
history. The numbers feed the daily spend caps and, later, the credit rates; they are
estimates, not the provider's invoice.
"""

from dataclasses import dataclass

# The day the prices below were read from the provider's pricing page.
PRICE_TABLE_VERSION = "2026-12-06"

_MILLION = 1_000_000


@dataclass(frozen=True)
class ModelPrice:
    """USD micros per million input tokens, per million output tokens and per returned image.
    An image model is priced per image, so its output-token price is zero."""

    input_per_million: int
    output_per_million: int
    per_image: int = 0


PRICES: dict[str, ModelPrice] = {
    "gemini-2.5-flash": ModelPrice(300_000, 2_500_000),
    "gemini-2.5-flash-lite": ModelPrice(100_000, 400_000),
    "gemini-2.5-flash-image": ModelPrice(300_000, 0, 39_000),
    "gemini-3.1-flash-image-preview": ModelPrice(500_000, 0, 67_000),
    "gemini-3-pro-image-preview": ModelPrice(2_000_000, 0, 134_000),
}

# A model missing from the list is priced at the dearest known rate for each part, so an
# unlisted model can never slip under the caps.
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
