"""Reading a provider's refusal, shared by the adapters that call HTTP APIs directly."""

from datetime import timedelta

import httpx


def retry_after(response: httpx.Response) -> timedelta | None:
    """How long the provider asks to wait, when it says so in seconds."""
    value = response.headers.get("Retry-After", "")
    return timedelta(seconds=int(value)) if value.isdigit() else None
