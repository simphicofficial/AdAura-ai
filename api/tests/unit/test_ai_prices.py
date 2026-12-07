import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.billing.ai_prices import (
    DEAREST,
    FREE,
    PRICE_TABLE_VERSION,
    PRICES,
    estimate_usd_micros,
    price_of,
)

usage = st.integers(min_value=0, max_value=5_000_000)
images = st.integers(min_value=0, max_value=20)


def test_the_price_list_is_dated() -> None:
    assert PRICE_TABLE_VERSION == "2026-12-06"
    assert all(price.input_per_million >= 0 and price.output_per_million >= 0
               and price.per_image >= 0 for price in PRICES.values())


def test_known_models_are_priced_from_the_list() -> None:
    # One image from the cheapest image model: about four cents, plus the prompt tokens.
    assert estimate_usd_micros("gemini-2.5-flash-image", input_tokens=0, output_tokens=1290,
                               image_count=1) == 39_000
    assert estimate_usd_micros("gemini-2.5-flash-image", input_tokens=1_000_000,
                               output_tokens=0, image_count=2) == 300_000 + 78_000
    # A text call: one million tokens in, one million out.
    assert estimate_usd_micros("gemini-2.5-flash", input_tokens=1_000_000,
                               output_tokens=1_000_000, image_count=0) == 2_800_000


def test_a_fixture_model_costs_nothing() -> None:
    assert price_of("fixture-planner-v1") is FREE
    assert estimate_usd_micros("fixture-image-v1", input_tokens=10_000, output_tokens=10_000,
                               image_count=3) == 0


def test_an_unknown_model_is_priced_at_the_dearest_rates() -> None:
    assert price_of("gemini-9-ultra") is DEAREST
    assert DEAREST.per_image == max(price.per_image for price in PRICES.values())
    unknown = estimate_usd_micros("gemini-9-ultra", input_tokens=1000, output_tokens=1000,
                                  image_count=1)
    for model in PRICES:
        assert unknown >= estimate_usd_micros(model, input_tokens=1000, output_tokens=1000,
                                              image_count=1)


def test_a_small_call_is_rounded_up_not_down() -> None:
    assert estimate_usd_micros("gemini-2.5-flash", input_tokens=1, output_tokens=0,
                               image_count=0) == 1
    assert estimate_usd_micros("gemini-2.5-flash", input_tokens=0, output_tokens=0,
                               image_count=0) == 0


def test_negative_usage_is_refused() -> None:
    for kwargs in ({"input_tokens": -1, "output_tokens": 0, "image_count": 0},
                   {"input_tokens": 0, "output_tokens": -1, "image_count": 0},
                   {"input_tokens": 0, "output_tokens": 0, "image_count": -1}):
        with pytest.raises(ValueError, match="negative"):
            estimate_usd_micros("gemini-2.5-flash", **kwargs)


@given(model=st.sampled_from([*PRICES, "unknown-model", "fixture-image-v1"]),
       tokens_in=usage, tokens_out=usage, count=images, extra=st.integers(0, 1000))
def test_an_estimate_is_never_negative_and_never_falls_with_more_usage(
    model: str, tokens_in: int, tokens_out: int, count: int, extra: int,
) -> None:
    base = estimate_usd_micros(model, input_tokens=tokens_in, output_tokens=tokens_out,
                               image_count=count)
    assert base >= 0
    assert estimate_usd_micros(model, input_tokens=tokens_in + extra, output_tokens=tokens_out,
                               image_count=count) >= base
    assert estimate_usd_micros(model, input_tokens=tokens_in, output_tokens=tokens_out + extra,
                               image_count=count) >= base
    assert estimate_usd_micros(model, input_tokens=tokens_in, output_tokens=tokens_out,
                               image_count=count + 1) >= base
    if not model.startswith("fixture-"):
        assert base <= estimate_usd_micros("unknown-model", input_tokens=tokens_in,
                                           output_tokens=tokens_out, image_count=count)
