"""What kind of plan change a request is (FR-139, D52).

The chosen plan is compared with the plan the running month is **paid at**, not with the plan
Paddle will charge next, because the two differ while a downgrade waits for the renewal:

- bigger than the paid plan: ``upgrade``, charged now for the rest of the month;
- smaller: ``downgrade``, free, starting at the renewal;
- the paid plan while a downgrade waits: ``keep``, which undoes it for free.

Only an upgrade may charge, so what charges is decided here and nowhere else.
"""

from dataclasses import dataclass
from typing import Literal

ChangeKind = Literal["upgrade", "downgrade", "keep"]
Refusal = Literal["plan_unchanged", "payment_needed", "downgrade_waiting", "plan_ending"]


@dataclass(frozen=True)
class CurrentPlan:
    status: str
    next_code: str  # what Paddle charges at the renewal
    paid_code: str  # what the running month is paid at
    paid_rank: int
    ending: bool  # Paddle has a cancellation, pause or resume scheduled


def classify(current: CurrentPlan, code: str, rank: int) -> ChangeKind | Refusal:
    if current.status != "active":
        return "payment_needed"
    if code == current.next_code:
        return "plan_unchanged"
    if code == current.paid_code:
        return "keep"
    if rank > current.paid_rank:
        # Paddle would credit the smaller price it has now, not the plan that was paid for.
        return "upgrade" if current.next_code == current.paid_code else "downgrade_waiting"
    # Without a renewal a smaller plan would never start.
    return "plan_ending" if current.ending else "downgrade"
