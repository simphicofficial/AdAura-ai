"""Capacity upgrade guidance (FR-140): when a limit of the current tier is reached, name the
next tier and what it adds. At the highest tier say so, and never invent a larger plan."""

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

AdviceKind = Literal["none", "next", "highest", "subscribe"]


@dataclass(frozen=True)
class Tier:
    code: str
    name: str
    rank: int
    monthly_credits: int
    campaign_slots: int
    connected_accounts: int


@dataclass(frozen=True)
class Advice:
    kind: AdviceKind
    tier: Tier | None
    # Limits of the current tier that are used up, in a fixed order.
    reached: tuple[str, ...]


def advise(tiers: Iterable[Tier], current: str | None, slots_used: int, accounts_used: int,
           credits: int) -> Advice:
    ladder = sorted(tiers, key=lambda tier: tier.rank)
    mine = next((tier for tier in ladder if tier.code == current), None)
    if mine is None:
        return Advice("subscribe", ladder[0] if ladder else None, ())
    reached = tuple(name for name, full in (
        ("campaign_slots", slots_used >= mine.campaign_slots),
        ("connected_accounts", accounts_used >= mine.connected_accounts),
        ("credits", credits <= 0),
    ) if full)
    if not reached:
        return Advice("none", None, ())
    bigger = [tier for tier in ladder if tier.rank > mine.rank]
    if not bigger:
        return Advice("highest", None, reached)
    return Advice("next", bigger[0], reached)
