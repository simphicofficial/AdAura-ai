"""Credit rules (FR-128 to FR-134, D5). Postgres enforces them under the usage lock; this module
states the same rules as pure functions so property tests can check them on every input.

- A reservation holds the quoted credits: monthly credits first, then top-up credits.
- Settlement releases every hold to the bucket it came from, then debits only what was
  delivered, monthly first. A charge of zero is a full release.
- Neither bucket can go below zero.
"""

from dataclasses import dataclass


class BillingError(Exception):
    code = "billing_error"


class InsufficientCredits(BillingError):
    code = "insufficient_credits"


class UnpricedOperation(BillingError):
    code = "operation_unavailable"


class ReadOnly(BillingError):
    code = "read_only"


class NoCapacity(BillingError):
    code = "no_capacity"


@dataclass(frozen=True)
class Balances:
    monthly: int
    top_up: int

    @property
    def total(self) -> int:
        return self.monthly + self.top_up


@dataclass(frozen=True)
class Hold:
    monthly: int
    top_up: int

    @property
    def total(self) -> int:
        return self.monthly + self.top_up


def split_hold(balances: Balances, cost: int) -> Hold:
    """Which bucket pays for ``cost``. Raises ``InsufficientCredits`` when both together fall
    short; never takes a bucket below zero."""
    if cost < 0:
        raise ValueError("cost must not be negative")
    monthly = min(max(balances.monthly, 0), cost)
    top_up = cost - monthly
    if top_up > max(balances.top_up, 0):
        raise InsufficientCredits(f"needs {cost}, has {balances.total}")
    return Hold(monthly, top_up)


def apply_hold(balances: Balances, hold: Hold) -> Balances:
    return Balances(balances.monthly - hold.monthly, balances.top_up - hold.top_up)


def settlement(hold: Hold, charge: int) -> Hold:
    """The debit per bucket after releasing ``hold`` and charging ``charge`` of it."""
    if not 0 <= charge <= hold.total:
        raise ValueError("charge must be between 0 and the quoted credits")
    monthly = min(charge, hold.monthly)
    return Hold(monthly, charge - monthly)


def apply_settlement(balances: Balances, hold: Hold, charge: int) -> Balances:
    debit = settlement(hold, charge)
    return Balances(
        balances.monthly + hold.monthly - debit.monthly,
        balances.top_up + hold.top_up - debit.top_up,
    )
