"""Senders that reach nobody: a fixture for local runs and tests, and email switched off."""

from collections.abc import Sequence

from adaura.adapters.email.base import (
    KEY_REUSED,
    OFF,
    EmailError,
    EmailMessage,
    EmailReceipt,
)


class FixtureSender:
    """Keeps emails in ``sent`` instead of sending them, with the same rules for keys as a real
    service. ``script`` holds errors to raise first, one per call."""

    provider = "fixture"

    def __init__(self, script: Sequence[EmailError] = ()) -> None:
        self._script = list(script)
        self.sent: list[EmailMessage] = []

    async def send(self, message: EmailMessage) -> EmailReceipt:
        if self._script:
            raise self._script.pop(0)
        known = next((sent for sent in self.sent if sent.key == message.key), None)
        if known is None:
            self.sent.append(message)
        elif known != message:
            raise EmailError(KEY_REUSED)
        return EmailReceipt(self.provider, f"fixture-{message.key}")

    async def aclose(self) -> None:
        return None


class UnavailableSender:
    """Email is switched off, or its key or sender address is missing."""

    provider = "off"

    async def send(self, message: EmailMessage) -> EmailReceipt:
        raise EmailError(OFF)

    async def aclose(self) -> None:
        return None
