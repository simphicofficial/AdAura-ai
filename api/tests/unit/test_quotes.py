"""Only what is asked for is priced (FR-126)."""
from __future__ import annotations

import asyncio
from contextlib import nullcontext
from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid4

import pytest

from adaura.adapters import quotes
from adaura.adapters.quotes import (
    COPY_OPERATION,
    VISUAL_OPERATION,
    QuoteLine,
    UnpricedOperation,
    quote_set,
)

CONN = cast(Any, SimpleNamespace(info=SimpleNamespace(pipeline_status=0), pipeline=nullcontext))


@pytest.fixture
def prices(monkeypatch: pytest.MonkeyPatch) -> dict[str, tuple[int, int]]:
    """The rate in force for each operation, as version and credits. The business has 10."""
    rates = {VISUAL_OPERATION: (3, 2), COPY_OPERATION: (1, 1)}

    async def rate(_: Any, operation: str) -> tuple[int, int] | None:
        return rates.get(operation)

    async def available(*_: Any) -> int:
        return 10

    monkeypatch.setattr(quotes, "_rate", rate)
    monkeypatch.setattr(quotes, "_available", available)
    return rates


def test_a_new_set_is_priced_with_its_copy(prices: dict[str, tuple[int, int]]) -> None:
    quote = asyncio.run(quote_set(CONN, uuid4(), 4))
    assert quote.lines == (QuoteLine(VISUAL_OPERATION, 4, 2, 3), QuoteLine(COPY_OPERATION, 1, 1, 1))
    assert (quote.available, quote.max_affordable_target) == (10, 4)


@pytest.mark.parametrize(("missing", "visuals", "copy"), [
    (COPY_OPERATION, 2, False), (VISUAL_OPERATION, 0, True)])
def test_a_retry_needs_no_price_for_what_it_does_not_make(
        prices: dict[str, tuple[int, int]], missing: str, visuals: int, copy: bool) -> None:
    del prices[missing]
    quote = asyncio.run(quote_set(CONN, uuid4(), visuals, copy=copy, new=False))
    assert [line.operation for line in quote.lines] == [COPY_OPERATION if copy else
                                                        VISUAL_OPERATION]
    assert quote.available == 10


def test_a_set_with_an_unpriced_part_is_refused(
        prices: dict[str, tuple[int, int]]) -> None:
    del prices[COPY_OPERATION]
    with pytest.raises(UnpricedOperation):
        asyncio.run(quote_set(CONN, uuid4(), 4))
