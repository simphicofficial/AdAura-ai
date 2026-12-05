"""Timing advice for an occasion (FR-037). Deterministic: no model call.

The ideal start is ``lead_days`` before the occasion. When that day has passed the plan is
compressed: it starts today and runs more ads a week. Phases:

1. **Set the direction**, from the start until a week before (only when there is time).
2. **Build momentum**, the final week.
3. **Occasion day**.

A season or date range already in progress gets one "keep it visible" phase.
"""

from dataclasses import dataclass
from datetime import date, timedelta

FINAL_WEEK = 7


@dataclass(frozen=True)
class Phase:
    on: date
    label: str
    focus: str


@dataclass(frozen=True)
class Timing:
    suggested_start: date
    ads_per_week: int
    tone: str
    compressed: bool
    phases: tuple[Phase, ...]


def ads_per_week(days_left: int) -> int:
    if days_left <= 3:
        return 7
    if days_left <= FINAL_WEEK:
        return 5
    if days_left <= 21:
        return 3
    return 2


def advise(occasion: date, end: date | None, today: date, lead_days: int,
           tone: str) -> Timing | None:
    """Advice for an occurrence, or None once it is over."""
    if end is not None and occasion <= today <= end:
        return Timing(today, 3, tone, False, (
            Phase(today, "Keep it visible",
                  f"Refresh the creative weekly until {end.isoformat()}. {tone}."),
        ))
    days_left = (occasion - today).days
    if days_left < 0:
        return None
    ideal = occasion - timedelta(days=lead_days)
    start = max(today, ideal)
    final_week = occasion - timedelta(days=FINAL_WEEK)
    phases: list[Phase] = []
    if start < final_week:
        phases.append(Phase(start, "Set the direction",
                            "Approve a brief and choose the creative direction."))
    if days_left > 0:
        momentum = max(start, final_week)
        phases.append(Phase(momentum, "Build momentum",
                            f"Run {ads_per_week((occasion - momentum).days)} ads a week. "
                            f"{tone} copy."))
    phases.append(Phase(occasion, "Occasion day",
                        "Make the offer clear with a direct call to action."))
    return Timing(start, ads_per_week(days_left), tone, ideal < today, tuple(phases))
