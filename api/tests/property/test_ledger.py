"""Credit ledger invariants under any sequence of reservations and settlements (FR-128-134)."""

from hypothesis import strategies as st
from hypothesis.stateful import RuleBasedStateMachine, initialize, invariant, precondition, rule

from adaura.domain.billing.credits import (
    Balances,
    Hold,
    InsufficientCredits,
    apply_hold,
    apply_settlement,
    split_hold,
)


class Ledger(RuleBasedStateMachine):
    @initialize(monthly=st.integers(0, 200), top_up=st.integers(0, 200))
    def start(self, monthly: int, top_up: int) -> None:
        self.granted = Balances(monthly, top_up)
        self.balances = self.granted
        self.holds: list[Hold] = []
        self.charged = Balances(0, 0)

    @rule(cost=st.integers(1, 12))
    def reserve(self, cost: int) -> None:
        before = self.balances
        try:
            hold = split_hold(before, cost)
        except InsufficientCredits:
            assert before.total < cost
            return
        # Monthly credits are always spent before top-up credits.
        assert hold.monthly == min(before.monthly, cost)
        self.balances = apply_hold(before, hold)
        self.holds.append(hold)

    @precondition(lambda self: bool(self.holds))
    @rule(index=st.integers(0, 50), fraction=st.floats(0, 1))
    def settle(self, index: int, fraction: float) -> None:
        hold = self.holds.pop(index % len(self.holds))
        charge = int(hold.total * fraction)
        after = apply_settlement(self.balances, hold, charge)
        # A settlement never takes more than the hold, and returns the rest to its bucket.
        assert after.total == self.balances.total + hold.total - charge
        self.charged = Balances(
            self.charged.monthly + (self.balances.monthly + hold.monthly - after.monthly),
            self.charged.top_up + (self.balances.top_up + hold.top_up - after.top_up),
        )
        self.balances = after

    @invariant()
    def never_negative(self) -> None:
        assert self.balances.monthly >= 0 and self.balances.top_up >= 0

    @invariant()
    def credits_are_conserved(self) -> None:
        held = sum(h.total for h in self.holds)
        assert self.balances.total + held + self.charged.total == self.granted.total

    @invariant()
    def no_bucket_pays_for_another(self) -> None:
        held_monthly = sum(h.monthly for h in self.holds)
        assert self.balances.monthly + held_monthly + self.charged.monthly == self.granted.monthly


TestLedger = Ledger.TestCase
