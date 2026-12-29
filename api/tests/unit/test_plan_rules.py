"""Plan validation, serialization, edits, the deterministic draft and the guide (FR-025–031)."""

from dataclasses import replace
from datetime import date, timedelta
from uuid import uuid4

import pytest
from hypothesis import example, given, settings
from hypothesis import strategies as st

from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.campaigns.guide import guide
from adaura.domain.planning.drafting import draft
from adaura.domain.planning.occasions import Region
from adaura.domain.planning.plans import (
    Brief,
    Budget,
    OccasionRef,
    Phase,
    PlanInvalid,
    PlanningInput,
    PlanRequest,
    apply_edit,
    default_currency,
    fingerprint,
    from_document,
    to_document,
    validate,
)

TODAY = date(2026, 12, 5)
START = TODAY + timedelta(days=1)


def brief(**changes: object) -> Brief:
    base = Brief(
        objective=Objective.SALES, audience="Women 25-40 in Lahore", key_message="Lawn 2027",
        tone="Warm", starts_on=START, ends_on=START + timedelta(days=9),
        budget=Budget(100_000, "PKR", "lifetime"),
        phases=(Phase("Launch", START, START + timedelta(days=4), 3, 40_000, "Introduce"),
                Phase("Sustain", START + timedelta(days=5), START + timedelta(days=9), 3,
                      60_000, "Repeat")),
        hashtags=("#Lawn", "lawn", "Eid"), rationale="Because.",
    )
    return replace(base, **changes)  # type: ignore[arg-type]


def inputs(**changes: object) -> PlanningInput:
    base = PlanningInput(
        today=TODAY, region=Region.PK, campaign_name="Winter", objective=Objective.SALES,
        product_name="Shawl", product_description="Soft wool", presentation_mode="product_only",
        brand={"brand_name": "Zara Studio", "target_audience": "Women 25-40",
               "brand_voice": "Calm", "monthly_budget": 30000},
    )
    return replace(base, **changes)  # type: ignore[arg-type]


def test_a_valid_brief_is_normalized() -> None:
    checked = validate(brief(audience="  Women  "), TODAY)
    assert checked.hashtags == ("#Lawn", "#Eid")
    assert checked.audience == "Women"


@pytest.mark.parametrize(("changes", "field"), [
    ({"placement": "instagram_story"}, "placement"),
    ({"starts_on": TODAY}, "starts_on"),
    ({"audience": " "}, "audience"),
    ({"key_message": "x" * 301}, "key_message"),
    ({"budget": Budget(100_000, "EUR", "lifetime")}, "budget.currency"),
    ({"budget": Budget(0, "PKR", "lifetime")}, "budget.amount_minor"),
    ({"budget": Budget(100_001, "PKR", "lifetime")}, "phases.allocation"),
    ({"phases": ()}, "phases"),
    ({"hashtags": ("two words",)}, "hashtags"),
    ({"hashtags": tuple(f"#t{i}" for i in range(11))}, "hashtags"),
])
def test_rule_breaks_are_listed(changes: dict[str, object], field: str) -> None:
    with pytest.raises(PlanInvalid) as refused:
        validate(brief(**changes), TODAY)
    assert field in refused.value.issues


def test_phases_must_follow_each_other_and_end_on_the_last_day() -> None:
    gap = brief(phases=(Phase("A", START, START + timedelta(days=3), 3, 40_000, ""),
                        Phase("B", START + timedelta(days=5), START + timedelta(days=9), 3,
                              60_000, "")))
    with pytest.raises(PlanInvalid) as refused:
        validate(gap, TODAY)
    assert "phases.1.starts_on" in refused.value.issues
    short = brief(phases=(Phase("A", START, START + timedelta(days=3), 3, 100_000, ""),))
    with pytest.raises(PlanInvalid) as refused:
        validate(short, TODAY)
    assert "phases" in refused.value.issues


def test_daily_budget_totals_over_the_days() -> None:
    daily = brief(budget=Budget(10_000, "PKR", "daily"))
    assert daily.total_minor == 100_000
    assert validate(daily, TODAY).total_minor == 100_000


def test_a_campaign_lasts_at_most_ninety_days() -> None:
    long = brief(ends_on=START + timedelta(days=91),
                 phases=(Phase("A", START, START + timedelta(days=91), 3, 100_000, ""),))
    with pytest.raises(PlanInvalid) as refused:
        validate(long, TODAY)
    assert "ends_on" in refused.value.issues


def test_documents_round_trip_and_fingerprints_are_stable() -> None:
    occasion = OccasionRef(uuid4(), False, "2027", "Eid", START + timedelta(days=9))
    original = validate(brief(occasion=occasion), TODAY)
    restored = from_document(to_document(original))
    assert restored == original
    assert fingerprint(restored) == fingerprint(original)
    assert fingerprint(replace(original, tone="Bold")) != fingerprint(original)


@pytest.mark.parametrize("doc", [{}, {"objective": "sales"}, {"objective": "nope"},
                                 {**to_document(brief()), "phases": [{"name": "x"}]}])
def test_malformed_documents_are_refused(doc: dict[str, object]) -> None:
    with pytest.raises(PlanInvalid):
        from_document(doc)


def test_edits_replace_sent_fields_and_refuse_the_rest() -> None:
    edited = apply_edit(brief(), {"tone": "Bold", "hashtags": ["#Winter"]})
    assert edited.tone == "Bold" and edited.hashtags == ("#Winter",)
    with pytest.raises(PlanInvalid) as refused:
        apply_edit(brief(), {"objective": "awareness", "placement": "reels"})
    assert set(refused.value.issues) == {"objective", "placement"}


def test_plan_requests_round_trip() -> None:
    request = PlanRequest(occasion_id=uuid4(), occurrence="2027", starts_on=START,
                          budget_minor=5000, budget_kind="daily", currency="PKR")
    assert PlanRequest.from_payload(request.to_payload()) == request
    assert PlanRequest().to_payload() == {}


def test_money_is_in_dollars_unless_a_campaign_already_has_a_currency() -> None:
    assert default_currency(None) == default_currency("usd") == "USD"
    assert default_currency("PKR") == "PKR", "a saved amount keeps the currency it was typed in"
    small = draft(inputs(brand={}))
    assert (small.budget.currency, small.total_minor) == ("USD", 14_000), "about $10 a day"


def test_the_draft_without_an_occasion_is_valid() -> None:
    plan = validate(draft(inputs()), TODAY)
    assert plan.starts_on == START and plan.days == 14
    assert plan.budget.currency == "USD"
    assert [p.name for p in plan.phases] == ["Launch", "Sustain"]
    assert "Objective: sales." in plan.rationale


def test_the_draft_for_an_occasion_ends_on_its_day() -> None:
    eid = OccasionRef(uuid4(), False, "1448", "Eid-ul-Fitr", TODAY + timedelta(days=30))
    plan = validate(draft(inputs(occasion=eid, occasion_lead_days=21, occasion_tone="Festive",
                                 occasion_hashtags=("#EidMubarak",), feedback="More urgency")),
                    TODAY)
    assert plan.ends_on == eid.date and plan.days == 22
    assert plan.phases[-1].name == "Occasion day" and plan.phases[-1].ads_per_week == 7
    assert plan.tone == "Festive" and "#EidMubarak" in plan.hashtags
    assert "Timed for Eid-ul-Fitr" in plan.rationale and "feedback" in plan.rationale


@settings(max_examples=200, deadline=None)
@given(
    lead=st.integers(min_value=1, max_value=120),
    days_ahead=st.integers(min_value=1, max_value=200),
    with_occasion=st.booleans(),
    start_in=st.one_of(st.none(), st.integers(min_value=-5, max_value=60)),
    budget=st.one_of(st.none(), st.integers(min_value=1, max_value=10**9)),
    kind=st.one_of(st.none(), st.sampled_from(["daily", "lifetime"])),
    monthly=st.one_of(st.none(), st.integers(min_value=1, max_value=10**7)),
)
# A budget smaller than the phase weights once rounded a phase down to nothing.
@example(lead=1, days_ahead=1, with_occasion=False, start_in=None, budget=2, kind=None,
         monthly=None)
@example(lead=30, days_ahead=30, with_occasion=True, start_in=None, budget=3, kind="lifetime",
         monthly=None)
def test_every_draft_passes_validation(lead: int, days_ahead: int, with_occasion: bool,
                                       start_in: int | None, budget: int | None,
                                       kind: str | None, monthly: int | None) -> None:
    occasion = (OccasionRef(uuid4(), True, "x", "Sale", TODAY + timedelta(days=days_ahead))
                if with_occasion else None)
    request = PlanRequest(
        starts_on=TODAY + timedelta(days=start_in) if start_in is not None else None,
        budget_minor=budget, budget_kind=kind)  # type: ignore[arg-type]
    plan = draft(inputs(occasion=occasion, occasion_lead_days=lead, request=request,
                        brand={"monthly_budget": monthly} if monthly else {}))
    checked = validate(plan, TODAY)
    assert sum(p.allocation_minor for p in checked.phases) == checked.total_minor


def test_the_guide_follows_the_stage() -> None:
    fresh = guide("brief", "product_only")
    assert [s.state for s in fresh.stages][:3] == ["done", "current", "upcoming"]
    assert fresh.next_action == "Generate a plan."
    review = guide("plan_review", "on_model")
    assert review.stages[2].state == "current"
    creative = next(s for s in review.stages if s.key == "creative_input")
    assert creative.required_inputs == ("product_image", "model", "fitting")
    assert guide("unknown", "product_only").next_action == "Continue with the current stage."
    # The on-model path names its two extra steps; the product-only path never mentions them.
    on_model = guide("creative_input", "on_model").next_action
    assert "fitting" in on_model and "model" in on_model
    assert "fitting" not in guide("creative_input", "product_only").next_action
    assert guide("brief", "on_model").next_action == "Generate a plan."


# What the brief asks for (FR-025, FR-079, D63) --------------------------------------------------


def test_the_example_plan_runs_for_the_days_and_the_audience_asked_for() -> None:
    asked = draft(inputs(request=PlanRequest(starts_on=START, days=30, audience="Students")))
    assert (asked.starts_on, asked.days, asked.audience) == (START, 30, "Students")
    assert validate(asked, TODAY).days == 30
    assert draft(inputs()).days == 14


def test_an_occasion_still_decides_the_last_day() -> None:
    day = START + timedelta(days=20)
    eid = OccasionRef(uuid4(), False, "2027", "Eid", day)
    timed = draft(inputs(occasion=eid, request=PlanRequest(days=10)))
    assert (timed.starts_on, timed.ends_on) == (day - timedelta(days=9), day)


def test_a_request_is_completed_by_what_was_said_before() -> None:
    earlier = PlanRequest(days=14, notes="Calm", budget_minor=100, budget_kind="daily",
                          currency="PKR")
    now = PlanRequest(days=30, budget_minor=900, budget_kind="lifetime", currency="PKR")
    merged = now.over(earlier)
    assert (merged.days, merged.notes) == (30, "Calm")
    assert (merged.budget_minor, merged.budget_kind) == (900, "lifetime")
    assert PlanRequest.from_payload(merged.to_payload()) == merged
