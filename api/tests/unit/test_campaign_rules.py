from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.brand.profile import BrandFields
from adaura.domain.campaigns.campaigns import (
    Campaign,
    CampaignInputs,
    CampaignRefused,
    Cursor,
    Objective,
    PresentationMode,
    check_can_create,
    decode_cursor,
    editable_fields,
    encode_cursor,
    normalize_inputs,
    plan_edit,
    planned_by_brief,
    prefill,
)
from adaura.domain.campaigns.lifecycle import CampaignStatus
from adaura.domain.identity.roles import MemberRole

NOW = datetime(2026, 12, 5, 10, tzinfo=UTC)
INPUTS = CampaignInputs("Eid edit", Objective.SALES, "Lawn suit", "Three-piece",
                        PresentationMode.ON_MODEL)


def campaign(status: CampaignStatus = CampaignStatus.DRAFT, revision: int = 3) -> Campaign:
    return Campaign(uuid4(), INPUTS, status, "brief", revision, uuid4(), 2, uuid4(), None,
                    NOW, NOW)


def test_only_editors_with_a_complete_brand_create_drafts() -> None:
    check_can_create(MemberRole.EDITOR, brand_complete=True)
    with pytest.raises(CampaignRefused, match="forbidden"):
        check_can_create(MemberRole.VIEWER, brand_complete=True)
    with pytest.raises(CampaignRefused, match="brand_incomplete"):
        check_can_create(MemberRole.OWNER, brand_complete=False)


def test_inputs_are_trimmed_and_a_blank_description_is_cleared() -> None:
    cleaned = normalize_inputs(replace(INPUTS, name="  Eid  ", product_description="   "))
    assert cleaned.name == "Eid" and cleaned.product_description is None


def test_a_draft_accepts_every_field() -> None:
    plan = plan_edit(campaign(), {"objective": "traffic", "name": "New"}, 3, MemberRole.EDITOR)
    assert plan.changed == ("name", "objective") and plan.status is CampaignStatus.DRAFT
    assert plan.inputs.objective is Objective.TRAFFIC


def test_a_material_change_in_review_returns_to_draft_but_a_rename_does_not() -> None:
    material = plan_edit(campaign(CampaignStatus.REVIEW), {"presentation_mode": "product_only"},
                         3, MemberRole.OWNER)
    assert material.status is CampaignStatus.DRAFT
    rename = plan_edit(campaign(CampaignStatus.REVIEW), {"name": "Renamed"}, 3, MemberRole.OWNER)
    assert rename.status is CampaignStatus.REVIEW


@pytest.mark.parametrize("status", [CampaignStatus.SUBMITTED, CampaignStatus.ACTIVE,
                                    CampaignStatus.PAUSED, CampaignStatus.FAILED])
def test_after_review_only_the_name_can_change(status: CampaignStatus) -> None:
    assert plan_edit(campaign(status), {"name": "Label"}, 3, MemberRole.OWNER).changed == ("name",)
    with pytest.raises(CampaignRefused) as refused:
        plan_edit(campaign(status), {"name": "Label", "objective": "traffic"}, 3,
                  MemberRole.OWNER)
    assert refused.value.code == "not_editable" and refused.value.fields == ("objective",)
    assert refused.value.status is status


def test_an_unknown_enum_value_is_refused_with_its_field() -> None:
    with pytest.raises(CampaignRefused) as refused:
        plan_edit(campaign(), {"objective": "leads"}, 3, MemberRole.OWNER)
    assert refused.value.code == "invalid_value" and refused.value.fields == ("objective",)


def test_a_completed_campaign_cannot_change() -> None:
    assert editable_fields(CampaignStatus.COMPLETED) == frozenset()
    with pytest.raises(CampaignRefused, match="not_editable"):
        plan_edit(campaign(CampaignStatus.COMPLETED), {"name": "x"}, 3, MemberRole.OWNER)


def test_an_unchanged_value_is_not_a_change_even_where_editing_is_closed() -> None:
    plan = plan_edit(campaign(CampaignStatus.COMPLETED), {"name": INPUTS.name}, 3,
                     MemberRole.OWNER)
    assert plan.changed == ()


def test_viewer_and_stale_revision_are_refused_before_anything_else() -> None:
    with pytest.raises(CampaignRefused, match="forbidden"):
        plan_edit(campaign(), {"name": "x"}, 3, MemberRole.VIEWER)
    with pytest.raises(CampaignRefused, match="stale_revision"):
        plan_edit(campaign(), {"name": "x"}, 2, MemberRole.OWNER)


@pytest.mark.parametrize("field", ["name", "objective", "product_name", "presentation_mode"])
def test_required_fields_cannot_be_cleared(field: str) -> None:
    with pytest.raises(CampaignRefused) as refused:
        plan_edit(campaign(), {field: "   " if field.endswith("name") else None}, 3,
                  MemberRole.OWNER)
    assert refused.value.code == "required" and refused.value.fields == (field,)


def test_prefill_without_history_uses_the_brand_only() -> None:
    brand = BrandFields(brand_name="Noor", product_description="Lawn suits")
    suggestion = prefill(brand, None, NOW)
    assert suggestion.name == "Noor December 2026"
    assert suggestion.product_description == "Lawn suits"
    assert suggestion.objective is None and suggestion.based_on_campaign_id is None
    assert suggestion.sources == {"product_description": "brand", "name": "brand"}


def test_prefill_with_history_suggests_the_latest_campaign_choices() -> None:
    latest = campaign(CampaignStatus.ACTIVE)
    suggestion = prefill(BrandFields(), latest, NOW)
    assert suggestion.objective is Objective.SALES
    assert suggestion.presentation_mode is PresentationMode.ON_MODEL
    assert suggestion.product_name == "Lawn suit"
    assert suggestion.product_description == "Three-piece"
    assert suggestion.sources["product_description"] == "history"
    assert suggestion.based_on_campaign_id == latest.id and suggestion.name is None


@given(st.datetimes(timezones=st.just(UTC)), st.uuids())
def test_cursors_round_trip(moment: datetime, identifier: object) -> None:
    cursor = Cursor(moment, identifier)  # type: ignore[arg-type]
    assert decode_cursor(encode_cursor(cursor)) == cursor


@pytest.mark.parametrize("token", ["", "%%%", "bm90IGpzb24", encode_cursor(
    Cursor(NOW, uuid4())).replace("e", "x"), "eyJ1IjogIjIwMjYtMTItMDUiLCAiaSI6ICJ4In0"])
def test_malformed_cursors_are_refused(token: str) -> None:
    with pytest.raises(CampaignRefused, match="invalid_cursor"):
        decode_cursor(token)


def test_a_naive_cursor_time_is_refused() -> None:
    naive = encode_cursor(Cursor(NOW.replace(tzinfo=None) + timedelta(0), uuid4()))
    with pytest.raises(CampaignRefused, match="invalid_cursor"):
        decode_cursor(naive)


@pytest.mark.parametrize("stage", ["plan_review", "creative_input"])
def test_a_material_edit_after_planning_withdraws_the_plan_approval(stage: str) -> None:
    current = replace(campaign(), stage=stage)
    plan = plan_edit(current, {"product_name": "Shawl"}, 3, MemberRole.EDITOR)
    assert plan.stage == "brief" and plan.withdraw_approvals is True
    renamed = plan_edit(current, {"name": "New name"}, 3, MemberRole.EDITOR)
    assert renamed.stage == stage and renamed.withdraw_approvals is False


def test_a_material_edit_waits_while_a_plan_is_drafted() -> None:
    current = replace(campaign(), stage="planning")
    with pytest.raises(CampaignRefused, match="plan_in_progress") as refused:
        plan_edit(current, {"objective": "awareness", "name": "x"}, 3, MemberRole.EDITOR)
    assert refused.value.fields == ("objective",)
    assert plan_edit(current, {"name": "Renamed"}, 3, MemberRole.EDITOR).stage == "planning"


# The brief's own audience, dates and budget (FR-025, D63) -------------------------------------

START = date(2027, 1, 4)
WISHES = {"audience": "Women 25-40 in Lahore", "starts_on": START, "days": 21,
          "budget_minor": 400_000, "budget_kind": "daily", "currency": "PKR"}


def test_the_briefs_wishes_are_saved_without_withdrawing_an_approved_plan() -> None:
    approved = replace(campaign(), stage="content_review")
    plan = plan_edit(approved, WISHES, 3, MemberRole.EDITOR)
    assert plan.changed == tuple(WISHES) and plan.withdraw_approvals is False
    assert plan.stage == "content_review" and plan.inputs.days == 21


@pytest.mark.parametrize("stage", ["planning", "generating"])
def test_the_briefs_wishes_can_change_while_a_draft_is_made(stage: str) -> None:
    plan = plan_edit(replace(campaign(), stage=stage), {"days": 7}, 3, MemberRole.EDITOR)
    assert plan.changed == ("days",)


def test_a_budget_is_whole_or_absent() -> None:
    with pytest.raises(CampaignRefused) as refused:
        plan_edit(campaign(), {"budget_minor": 5_000}, 3, MemberRole.OWNER)
    assert refused.value.code == "required"
    assert refused.value.fields == ("budget_kind", "currency")
    stored = replace(campaign(), inputs=replace(INPUTS, **WISHES))  # type: ignore[arg-type]
    cleared = plan_edit(stored, {"budget_minor": None}, 3, MemberRole.OWNER)
    assert (cleared.inputs.budget_kind, cleared.inputs.currency) == (None, None)
    assert cleared.changed == ("budget_minor", "budget_kind", "currency")
    with pytest.raises(CampaignRefused, match="required"):
        normalize_inputs(replace(INPUTS, budget_minor=5_000))


def test_the_list_shows_the_briefs_own_numbers_until_a_plan_stands() -> None:
    brief = replace(INPUTS, **WISHES)  # type: ignore[arg-type]
    shown = planned_by_brief(brief)
    assert shown is not None and shown.source == "brief"
    assert (shown.starts_on, shown.ends_on) == (START, START + timedelta(days=20))
    assert (shown.total_minor, shown.currency) == (21 * 400_000, "PKR")
    whole = planned_by_brief(replace(brief, budget_kind="lifetime"))
    assert whole is not None and whole.total_minor == 400_000


def test_the_list_guesses_nothing_the_brief_does_not_say() -> None:
    assert planned_by_brief(INPUTS) is None
    dates = planned_by_brief(replace(INPUTS, starts_on=START, days=2))
    assert dates is not None and dates.total_minor is None and dates.ends_on is not None
    # A daily budget has no total without the number of days, and a start alone has no end.
    partial = planned_by_brief(replace(INPUTS, starts_on=START, budget_minor=5, budget_kind="daily",
                                   currency="PKR"))
    assert partial is not None
    assert (partial.ends_on, partial.total_minor) == (None, None)
