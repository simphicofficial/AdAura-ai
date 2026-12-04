from decimal import Decimal

import pytest

from adaura.domain.brand.profile import (
    BrandFields,
    BrandState,
    CopyLanguage,
    SetupState,
    VisualTreatment,
    missing_fields,
)
from adaura.domain.brand.rules import BrandRefused, plan_save
from adaura.domain.identity.roles import MemberRole

COMPLETE = BrandFields(
    brand_name="Noor Threads",
    fashion_category="Ready-to-wear",
    product_description="Embroidered lawn suits",
    target_audience="Women 22-45",
    primary_market="Lahore",
    copy_language=CopyLanguage.ROMAN_URDU,
    brand_voice="Elegant and warm",
    visual_treatment=VisualTreatment.LIFESTYLE,
    monthly_budget=Decimal("150000"),
)


def state(
    fields: BrandFields | None = None,
    setup: SetupState = SetupState.NOT_STARTED,
    revision: int = 0,
    return_step: int | None = None,
) -> BrandState:
    return BrandState(fields or BrandFields(), setup, return_step, revision, version=revision)


def test_missing_fields_follow_onboarding_order() -> None:
    first = missing_fields(BrandFields(brand_name="x"))[:2]
    assert first == ["fashion_category", "product_description"]
    assert missing_fields(COMPLETE) == []


def test_accent_color_is_optional_for_completion() -> None:
    assert COMPLETE.accent_color is None and missing_fields(COMPLETE) == []


def test_partial_save_keeps_state_and_reports_content_change() -> None:
    plan = plan_save(state(), {"brand_name": "Noor"}, "save", 0, None, MemberRole.EDITOR)
    assert plan.setup_state is SetupState.NOT_STARTED
    assert plan.fields.brand_name == "Noor" and plan.content_changed


def test_skip_defers_and_records_the_return_step() -> None:
    plan = plan_save(state(), {"brand_name": "Noor"}, "skip", 0, 3, MemberRole.OWNER)
    assert plan.setup_state is SetupState.DEFERRED and plan.return_step == 3


def test_skip_without_changes_does_not_create_a_version() -> None:
    plan = plan_save(state(), {}, "skip", 0, None, MemberRole.OWNER)
    assert plan.setup_state is SetupState.DEFERRED and plan.return_step == 1
    assert not plan.content_changed


def test_finish_lists_every_missing_field() -> None:
    with pytest.raises(BrandRefused) as refused:
        plan_save(state(), {"brand_name": "Noor"}, "finish", 0, None, MemberRole.OWNER)
    assert refused.value.code == "incomplete"
    assert "monthly_budget" in refused.value.missing and "brand_name" not in refused.value.missing


def test_finish_completes_and_clears_the_return_step() -> None:
    current = state(COMPLETE, SetupState.DEFERRED, revision=2, return_step=4)
    plan = plan_save(current, {}, "finish", 2, None, MemberRole.EDITOR)
    assert plan.setup_state is SetupState.COMPLETE and plan.return_step is None
    assert not plan.content_changed


def test_complete_profile_cannot_lose_a_required_field() -> None:
    current = state(COMPLETE, SetupState.COMPLETE, revision=3)
    with pytest.raises(BrandRefused) as refused:
        plan_save(current, {"target_audience": "  "}, "save", 3, None, MemberRole.OWNER)
    assert refused.value.code == "incomplete" and refused.value.missing == ["target_audience"]


def test_complete_profile_stays_complete_on_skip() -> None:
    current = state(COMPLETE, SetupState.COMPLETE, revision=3)
    plan = plan_save(current, {"brand_voice": "Minimal"}, "skip", 3, 2, MemberRole.OWNER)
    assert plan.setup_state is SetupState.COMPLETE and plan.return_step is None
    assert plan.content_changed


def test_blank_text_clears_an_optional_value() -> None:
    current = state(BrandFields(accent_color="#112233"), revision=1)
    plan = plan_save(current, {"accent_color": ""}, "save", 1, None, MemberRole.OWNER)
    assert plan.fields.accent_color is None


def test_unknown_keys_are_ignored() -> None:
    plan = plan_save(state(), {"business_id": "x"}, "save", 0, None, MemberRole.OWNER)
    assert not plan.content_changed


def test_viewer_cannot_save() -> None:
    with pytest.raises(BrandRefused) as refused:
        plan_save(state(), {"brand_name": "x"}, "save", 0, None, MemberRole.VIEWER)
    assert refused.value.code == "forbidden"


def test_stale_revision_is_refused() -> None:
    with pytest.raises(BrandRefused) as refused:
        plan_save(state(revision=2), {"brand_name": "x"}, "save", 1, None, MemberRole.OWNER)
    assert refused.value.code == "stale_revision"
