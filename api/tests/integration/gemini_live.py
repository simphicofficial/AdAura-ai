"""What the live Gemini tests share: the real text model, and waiting while it is busy."""

import asyncio
import os
from collections.abc import Awaitable, Callable

import pytest

from adaura.adapters.ai.gemini_text import GeminiText
from adaura.adapters.ai.provider_errors import (
    QUOTA_EXHAUSTED,
    RATE_LIMITED,
    UNAVAILABLE,
    ModelCallError,
)
from adaura.domain.campaigns.jobs import JobFailure
from adaura.settings import WorkerSettings


def live_text(model: str | None = None) -> GeminiText:
    """``model``, or ``ADAURA_LIVE_TEXT_MODEL``, or the development model (D58). Skips
    the test unless live calls are switched on and a key is set."""
    if os.getenv("ADAURA_RUN_LIVE_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_LIVE_TESTS=1 to call the Gemini API.")
    settings = WorkerSettings()
    if settings.gemini_api_key is None:
        pytest.skip("Set ADAURA_GEMINI_API_KEY for live checks.")
    return GeminiText(settings.gemini_api_key.get_secret_value(),
                      model or os.getenv("ADAURA_LIVE_TEXT_MODEL") or "gemini-3.5-flash-lite")


async def patiently[R](call: Callable[[], Awaitable[R]]) -> R:
    """A busy provider is the worker's retry case, so wait and ask again as a retried job
    would. One that stays busy skips the test, because nothing was checked."""
    for wait in (15, 30, 60, 0):
        try:
            return await call()
        except (JobFailure, ModelCallError, TimeoutError) as busy:
            code = getattr(busy, "code", "timeout")
            if code == QUOTA_EXHAUSTED:
                pytest.skip("The provider's daily limit is used up; nothing was verified.")
            if code not in ("timeout", RATE_LIMITED, UNAVAILABLE):
                raise
            print(f"\nprovider busy: {code}")
            if not wait:
                pytest.skip("The provider stayed busy; nothing was verified.")
            await asyncio.sleep(wait)
    raise AssertionError("unreachable")
