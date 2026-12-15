from adaura.domain.billing.capacity import Tier, advise

STARTER = Tier("sandbox_starter", "Starter", 1, 100, 3, 1)
GROWTH = Tier("sandbox_growth", "Growth", 2, 400, 10, 3)
TIERS = [GROWTH, STARTER]


def test_nothing_is_suggested_while_capacity_is_left() -> None:
    advice = advise(TIERS, "sandbox_starter", slots_used=1, accounts_used=0, credits=40)
    assert advice.kind == "none" and advice.tier is None and advice.reached == ()


def test_a_full_tier_points_to_the_next_with_its_capacity() -> None:
    advice = advise(TIERS, "sandbox_starter", slots_used=3, accounts_used=1, credits=0)
    assert advice.kind == "next" and advice.tier == GROWTH
    assert advice.reached == ("campaign_slots", "connected_accounts", "credits")


def test_the_highest_tier_never_invents_a_larger_plan() -> None:
    advice = advise(TIERS, "sandbox_growth", slots_used=10, accounts_used=0, credits=5)
    assert advice.kind == "highest" and advice.tier is None
    assert advice.reached == ("campaign_slots",)


def test_no_plan_suggests_the_smallest_tier() -> None:
    advice = advise(TIERS, None, slots_used=0, accounts_used=0, credits=0)
    assert advice.kind == "subscribe" and advice.tier == STARTER


def test_a_retired_plan_is_compared_by_its_own_limits() -> None:
    advice = advise(TIERS, "retired_plan", slots_used=0, accounts_used=0, credits=0)
    assert advice.kind == "subscribe" and advice.tier == STARTER
