"""A deterministic plan draft from the planner input.

The fixture text model returns this draft, so routine tests and local runs exercise the whole
planning path without a provider account (D17). It also documents what a model-made plan must
contain: dates, phases with cadence, an allocation that adds up, and a rationale tying the plan
to the supplied brand, product, objective and occasion (FR-025–028).
"""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from adaura.domain.planning.occasions import suggest_hashtags
from adaura.domain.planning.plans import (
    MAX_DAYS,
    Brief,
    Budget,
    Phase,
    PlanningInput,
    default_currency,
)
from adaura.domain.planning.timing import FINAL_WEEK, ads_per_week

DEFAULT_DAYS = 14
FALLBACK_TOTAL_MINOR = 1_500_000  # 15,000.00 in the business currency


def _dates(inputs: PlanningInput) -> tuple[date, date]:
    earliest = inputs.today + timedelta(days=1)
    requested = inputs.request.starts_on
    if inputs.occasion is not None and inputs.occasion.date >= earliest:
        ends = inputs.occasion.date
        # Asked to run for some days: they end on the occasion. Otherwise its own lead time.
        lead = (inputs.request.days - 1 if inputs.request.days
                else inputs.occasion_lead_days or DEFAULT_DAYS)
        starts = max(earliest, requested or ends - timedelta(days=lead))
    else:
        starts = max(earliest, requested or earliest)
        ends = starts + timedelta(days=(inputs.request.days or DEFAULT_DAYS) - 1)
    starts = min(starts, ends)
    return starts, min(ends, starts + timedelta(days=MAX_DAYS))


def _total(inputs: PlanningInput, days: int) -> tuple[int, str, int]:
    """(budget amount, kind, total spend) in minor units."""
    request = inputs.request
    kind = request.budget_kind or "lifetime"
    if request.budget_minor:
        amount = request.budget_minor
    else:
        monthly = inputs.brand.get("monthly_budget")
        if monthly:
            per_day = Decimal(str(monthly)) * 100 / 30
            amount = int(per_day) if kind == "daily" else int(per_day * days)
        else:
            amount = FALLBACK_TOTAL_MINOR // (DEFAULT_DAYS if kind == "daily" else 1)
    amount = max(amount, 1)
    return amount, kind, amount if kind == "lifetime" else amount * days


def _phase_dates(starts: date, ends: date, with_day: bool) -> list[tuple[str, date, date, str]]:
    days = (ends - starts).days + 1
    if days == 1:
        return [("Launch", starts, ends, "Make the offer clear with a direct call to action.")]
    if with_day:
        last = ends - timedelta(days=1)
        momentum = max(starts, ends - timedelta(days=FINAL_WEEK))
        phases = []
        if momentum > starts:
            phases.append(("Set the direction", starts, momentum - timedelta(days=1),
                           "Introduce the collection and build interest."))
        phases.append(("Build momentum", momentum, last, "Increase frequency and urgency."))
        phases.append(("Occasion day", ends, ends, "Make the offer clear with a direct call to "
                                                   "action."))
        return phases
    if days < 8:
        return [("Launch", starts, ends, "Introduce the product and invite a purchase.")]
    middle = starts + timedelta(days=days // 2 - 1)
    return [("Launch", starts, middle, "Introduce the product and its key benefit."),
            ("Sustain", middle + timedelta(days=1), ends, "Repeat the message with social "
                                                          "proof and a clear offer.")]


def _allocate(total: int, weights: list[int]) -> list[int]:
    """Split ``total`` by weight. Every phase gets at least 1, because a plan refuses a phase
    with no budget; the caller makes sure ``total`` covers that. Each phase takes 1 first and
    the rest is shared by weight, with the rounding left over going to the last phase."""
    spare = total - len(weights)
    weight_sum = sum(weights)
    shares = [1 + spare * w // weight_sum for w in weights]
    shares[-1] += total - sum(shares)
    return shares


def draft(inputs: PlanningInput) -> Brief:
    starts, ends = _dates(inputs)
    days = (ends - starts).days + 1
    amount, kind, total = _total(inputs, days)
    currency = default_currency(inputs.region, inputs.request.currency)
    with_day = inputs.occasion is not None and inputs.occasion.date == ends
    spans = _phase_dates(starts, ends, with_day)
    if total < len(spans):  # too little to split; one phase keeps every allocation positive
        spans = [("Launch", starts, ends, spans[-1][3])]
    cadences = [ads_per_week((ends - first).days) for _, first, _, _ in spans]
    weights = [((last - first).days + 1) * c for (_, first, last, _), c in zip(spans, cadences,
                                                                                 strict=True)]
    allocations = _allocate(total, weights)
    phases = tuple(Phase(name, first, last, cadence, share, focus)
                   for (name, first, last, focus), cadence, share
                   in zip(spans, cadences, allocations, strict=True))

    brand: dict[str, Any] = dict(inputs.brand)
    description = inputs.product_description or brand.get("product_description") or ""
    key_message = f"{inputs.product_name}: {description}".strip(": ")[:300]
    tone = inputs.occasion_tone or brand.get("brand_voice") or "Warm and clear"
    asked = inputs.request.audience
    audience = asked or brand.get("target_audience") or "People interested in the brand's fashion"
    hashtags = suggest_hashtags(inputs.occasion_hashtags, brand.get("brand_name"))

    reasons = [
        f"Objective: {inputs.objective.value}.",
        f"Audience from the {'brief' if asked else 'brand profile'}: {audience}.",
        f"Product: {inputs.product_name} ({inputs.presentation_mode.replace('_', ' ')}).",
        f"Runs {days} days from {starts.isoformat()} to {ends.isoformat()}.",
    ]
    if inputs.occasion is not None:
        reasons.append(f"Timed for {inputs.occasion.name} on {inputs.occasion.date.isoformat()}.")
    if inputs.feedback:
        reasons.append("Revised after reviewer feedback.")
    return Brief(
        objective=inputs.objective,
        audience=str(audience)[:500],
        key_message=key_message or inputs.product_name,
        tone=str(tone)[:120],
        starts_on=starts,
        ends_on=ends,
        budget=Budget(amount, currency, kind),  # type: ignore[arg-type]
        phases=phases,
        hashtags=hashtags,
        occasion=inputs.occasion,
        rationale=" ".join(reasons)[:1000],
    )
