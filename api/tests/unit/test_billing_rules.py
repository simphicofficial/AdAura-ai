"""Pure billing and notice rules."""

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.billing.credits import (
    Balances,
    Hold,
    InsufficientCredits,
    settlement,
    split_hold,
)
from adaura.domain.billing.entitlements import (
    NO_PLAN,
    Entitlement,
    EntitlementSource,
    SlotKind,
    Usage,
    WriteMode,
)
from adaura.domain.campaigns.notifications import outcome_notice


@given(st.integers(0, 50), st.integers(0, 50), st.integers(0, 120))
def test_holds_spend_monthly_first_and_never_overdraw(monthly: int, top_up: int, cost: int) -> None:
    try:
        hold = split_hold(Balances(monthly, top_up), cost)
    except InsufficientCredits:
        assert monthly + top_up < cost
        return
    assert hold.total == cost and hold.monthly == min(monthly, cost)
    assert 0 <= hold.top_up <= top_up


def test_invalid_amounts_are_rejected() -> None:
    with pytest.raises(ValueError):
        split_hold(Balances(1, 1), -1)
    with pytest.raises(ValueError):
        settlement(Hold(1, 1), 3)


def test_free_slots_never_go_negative() -> None:
    plan = Entitlement("p", "P", 3, 1, WriteMode.FULL, EntitlementSource.OVERRIDE)
    usage = Usage(plan, 5, 0, 0, 0, 0)
    assert usage.free(SlotKind.CAMPAIGN) == 0 and usage.free(SlotKind.ACCOUNT) == 1
    assert NO_PLAN.writable and not Entitlement(
        None, None, 0, 0, WriteMode.READ_ONLY, EntitlementSource.NONE).writable


@pytest.mark.parametrize(
    ("status", "kind"),
    [("succeeded", "job.succeeded"), ("failed", "job.failed"), ("running", None)],
)
def test_only_outcomes_produce_notices(status: str, kind: str | None) -> None:
    notice = outcome_notice(status, "Read reference", None)
    assert (notice.kind if notice else None) == kind
    if notice and kind == "job.failed":
        assert notice.body == "The task could not be completed."
