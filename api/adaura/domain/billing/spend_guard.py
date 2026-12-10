"""Daily limits on what AdAura spends on AI (D40). Pure: no I/O.

Credits limit what a business can ask for. These caps limit what a bug, a stolen session or a
retry storm can cost AdAura itself: a number of model calls and an estimated cost per business
per UTC day, and an estimated cost for the whole platform. They are checked before credits are
held and again by the worker before each model call. Calls already in flight can overshoot a
cap by at most the number of workers.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal

CapCode = Literal["ai_budget_reached", "ai_paused"]


@dataclass(frozen=True)
class Spend:
    """Totals since midnight UTC, from the usage rows."""

    business_calls: int
    business_usd_micros: int
    platform_usd_micros: int


@dataclass(frozen=True)
class Caps:
    calls_per_business: int
    usd_micros_per_business: int
    usd_micros_global: int


@dataclass(frozen=True)
class Verdict:
    allowed: bool
    code: CapCode | None = None
    resets_at: datetime | None = None

    def retry_after(self, now: datetime) -> int:
        """Whole seconds until the cap resets; at least one."""
        if self.resets_at is None:
            return 0
        return max(1, int((self.resets_at - now).total_seconds()) + 1)


def next_reset(now: datetime) -> datetime:
    """The next midnight UTC, always after ``now``."""
    day = now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    return day + timedelta(days=1)


def check(spend: Spend, caps: Caps, now: datetime) -> Verdict:
    """The business's own cap is reported first: it is the one a member can wait out. A cap of
    zero allows nothing."""
    resets_at = next_reset(now)
    if (spend.business_calls >= caps.calls_per_business
            or spend.business_usd_micros >= caps.usd_micros_per_business):
        return Verdict(False, "ai_budget_reached", resets_at)
    if spend.platform_usd_micros >= caps.usd_micros_global:
        return Verdict(False, "ai_paused", resets_at)
    return Verdict(True)
