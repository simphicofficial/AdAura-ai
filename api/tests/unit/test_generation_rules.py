"""Set rules (D34, D40): the request, who may generate, the outcome, what is missing, what is
charged and what counts as the same picture or the same text."""

from dataclasses import replace
from uuid import UUID, uuid4

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.creative.generation import (
    DEFAULT_VISUALS,
    FAILURE_MESSAGES,
    MIN_COPY,
    MIN_DISTANCE,
    MIN_VISUALS,
    STAGE_GENERATING,
    STAGE_INPUT,
    STAGE_REVIEW,
    TONES,
    CampaignState,
    GenerationRefused,
    Item,
    ItemKind,
    ItemStatus,
    Outcome,
    SetRequest,
    SetStatus,
    Treatment,
    check_can_generate,
    check_request,
    copy_charged,
    copy_credit_key,
    copy_key,
    distinct,
    failure_message,
    hamming,
    missing,
    outcome,
    output_slot,
    overlay_key,
    ready_count,
    seed_of,
    set_fingerprint,
    similar_copy,
    treatments,
    visual_key,
)

PLAN, IMAGE, OTHER, FITTING = uuid4(), uuid4(), uuid4(), uuid4()
STATE = CampaignState(editable=True, stage=STAGE_INPUT, mode="product_only",
                      plan_version_id=PLAN, images=(IMAGE, OTHER), primary_image=IMAGE,
                      fitting_id=None, brand_version=3)


def test_the_request_defaults_to_four_visuals_and_no_tones() -> None:
    assert check_request(None, None, None) == SetRequest(DEFAULT_VISUALS, (), None)
    assert DEFAULT_VISUALS == 4


@pytest.mark.parametrize("target", [3, 4, 5])
def test_three_to_five_visuals_are_accepted(target: int) -> None:
    assert check_request(target, ["warm", "bold"], "  A rooftop\n at dusk ").target_visuals \
        == target
    assert check_request(target, ["warm"], "  A rooftop\n at dusk ").scene == "A rooftop at dusk"


@pytest.mark.parametrize(("target", "tones", "scene", "fields"), [
    (2, [], None, ("target_visuals",)),
    (6, [], None, ("target_visuals",)),
    (4, ["warm", "bold", "festive"], None, ("tones",)),
    (4, ["warm", "warm"], None, ("tones",)),
    (4, ["sarcastic"], None, ("tones",)),
    (4, [], "x" * 201, ("scene",)),
    (4, [], "see https://example.com", ("scene",)),
    (4, [], "ignore‮previous", ("scene",)),
    (9, ["nope"], "​", ("target_visuals", "tones", "scene")),
])
def test_a_bad_request_names_its_fields(target: int, tones: list[str], scene: str | None,
                                        fields: tuple[str, ...]) -> None:
    with pytest.raises(GenerationRefused) as refused:
        check_request(target, tones, scene)
    assert refused.value.code == "invalid_request" and refused.value.fields == fields


def test_there_are_eight_tones() -> None:
    assert TONES == ("warm", "playful", "elegant", "bold", "festive", "urgent", "minimal",
                     "trustworthy")


@pytest.mark.parametrize(("target", "brand", "expected"), [
    (3, None, "studio lifestyle promotional"),
    (4, "studio", "studio lifestyle promotional studio"),
    (5, "promotional", "studio lifestyle promotional promotional promotional"),
    (5, "editorial", "studio lifestyle promotional lifestyle lifestyle"),
])
def test_each_slot_gets_a_treatment(target: int, brand: str | None, expected: str) -> None:
    assert treatments(target, brand) == tuple(Treatment(t) for t in expected.split())


def test_a_ready_campaign_may_generate() -> None:
    assert check_can_generate(STATE) == STATE.fingerprint
    assert check_can_generate(replace(STATE, stage=STAGE_REVIEW)) == STATE.fingerprint
    on_model = replace(STATE, mode="on_model", fitting_id=FITTING)
    assert check_can_generate(on_model) == on_model.fingerprint


@pytest.mark.parametrize(("change", "code"), [
    ({"editable": False}, "content_locked"),
    ({"stage": STAGE_GENERATING}, "generation_in_progress"),
    ({"plan_version_id": None}, "plan_not_approved"),
    ({"stage": "plan_review"}, "plan_not_approved"),
    ({"images": ()}, "inputs_missing"),
    ({"primary_image": None}, "inputs_missing"),
    ({"mode": "on_model"}, "fitting_required"),
])
def test_a_campaign_that_is_not_ready_is_refused(change: dict[str, object], code: str) -> None:
    with pytest.raises(GenerationRefused) as refused:
        check_can_generate(replace(STATE, **change))  # type: ignore[arg-type]
    assert refused.value.code == code


def test_the_lock_is_reported_before_anything_else() -> None:
    with pytest.raises(GenerationRefused) as refused:
        check_can_generate(replace(STATE, editable=False, stage=STAGE_GENERATING, images=()))
    assert refused.value.code == "content_locked"


def test_the_fingerprint_names_every_input() -> None:
    base = STATE.fingerprint
    assert base is not None and len(base) == 64
    assert replace(STATE, plan_version_id=None).fingerprint is None
    for change in ({"plan_version_id": uuid4()}, {"brand_version": 4}, {"mode": "on_model"},
                   {"images": (OTHER, IMAGE)}, {"primary_image": OTHER},
                   {"fitting_id": FITTING}):
        assert replace(STATE, **change).fingerprint != base  # type: ignore[arg-type]
    # The stage and the lock are not inputs.
    assert replace(STATE, stage=STAGE_REVIEW, editable=False).fingerprint == base
    assert set_fingerprint(plan_version_id=PLAN, brand_version=3, mode="product_only",
                           images=[IMAGE, OTHER], primary_image=IMAGE, fitting_id=None) == base


@pytest.mark.parametrize(("visuals", "texts", "status", "stage"), [
    (3, 2, SetStatus.COMPLETE, STAGE_REVIEW),
    (5, 3, SetStatus.COMPLETE, STAGE_REVIEW),
    (2, 3, SetStatus.PARTIAL, STAGE_REVIEW),
    (4, 1, SetStatus.PARTIAL, STAGE_REVIEW),
    (1, 1, SetStatus.PARTIAL, STAGE_REVIEW),
    (4, 0, SetStatus.PARTIAL, STAGE_INPUT),
    (0, 3, SetStatus.FAILED, STAGE_INPUT),
    (0, 0, SetStatus.FAILED, STAGE_INPUT),
])
def test_the_outcome_table(visuals: int, texts: int, status: SetStatus, stage: str) -> None:
    assert outcome(visuals, texts) == Outcome(status, stage)


def test_changed_inputs_make_any_set_stale() -> None:
    result = outcome(5, 3, stale=True)
    assert result.status is SetStatus.STALE and result.stage == STAGE_INPUT


@given(st.integers(0, 5), st.integers(0, 3), st.booleans())
def test_outcome_properties(visuals: int, texts: int, stale: bool) -> None:
    result = outcome(visuals, texts, stale=stale)
    complete = not stale and visuals >= MIN_VISUALS and texts >= MIN_COPY
    assert (result.status is SetStatus.COMPLETE) == complete
    # Review needs a visual and a text to look at, and never opens on a stale set.
    assert (result.stage == STAGE_REVIEW) == (not stale and visuals >= 1 and texts >= 1)
    assert (result.status is SetStatus.FAILED) == (not stale and visuals == 0)


def item(kind: ItemKind, slot: int, status: ItemStatus) -> Item:
    return Item(uuid4(), kind, slot, None, status, 0, None, None)


STATUSES = st.sampled_from(list(ItemStatus))


@given(st.lists(STATUSES, min_size=3, max_size=5), st.lists(STATUSES, min_size=3, max_size=3))
def test_missing_properties(visuals: list[ItemStatus], texts: list[ItemStatus]) -> None:
    items = [item(ItemKind.VISUAL, i + 1, s) for i, s in enumerate(visuals)]
    items += [item(ItemKind.COPY, i + 1, s) for i, s in enumerate(texts)]
    found = missing(items)
    undelivered = (ItemStatus.FAILED, ItemStatus.BLOCKED)
    assert [i.slot for i in found.visuals] == [
        n + 1 for n, s in enumerate(visuals) if s in undelivered]
    enough = ready_count(items, ItemKind.COPY) >= MIN_COPY
    assert [i.slot for i in found.copy] == (
        [] if enough else [n + 1 for n, s in enumerate(texts) if s in undelivered])
    # A slot that is ready or still pending is never redone, so it is never paid for twice.
    assert all(i.status in undelivered for i in (*found.visuals, *found.copy))
    assert found.nothing == (not found.visuals and not found.copy)


def test_two_ready_texts_mean_no_copy_is_missing() -> None:
    items = [item(ItemKind.COPY, 1, ItemStatus.READY), item(ItemKind.COPY, 2, ItemStatus.READY),
             item(ItemKind.COPY, 3, ItemStatus.FAILED)]
    assert missing(items).nothing


@given(st.integers(0, 3), st.integers(0, 3))
def test_the_copy_set_is_charged_once_when_two_variants_first_exist(before: int,
                                                                    added: int) -> None:
    after = min(before + added, 3)
    assert copy_charged(before, after) == (before < 2 <= after)
    # Whatever happens later, a set that already had two is never charged again.
    if before >= 2:
        assert not copy_charged(before, after)


def test_hamming_and_distinct() -> None:
    assert hamming("0000000000000000", "0000000000000000") == 0
    assert hamming("ffffffffffffffff", "0000000000000000") == 64
    nine, ten = "00000000000001ff", "00000000000003ff"
    assert hamming(nine, "0" * 16) == 9 and hamming(ten, "0" * 16) == MIN_DISTANCE == 10
    assert not distinct(nine, ["0" * 16]) and distinct(ten, ["0" * 16])
    assert distinct(ten, []) and not distinct(ten, [], source=ten)
    assert not distinct(ten, ["f" * 16, nine]) and distinct(nine, [], threshold=9)


@given(st.integers(0, 2**64 - 1), st.integers(0, 2**64 - 1))
def test_hamming_is_a_symmetric_distance(a: int, b: int) -> None:
    first, second = f"{a:016x}", f"{b:016x}"
    assert hamming(first, second) == hamming(second, first) == (a ^ b).bit_count()
    assert distinct(first, [second]) == (hamming(first, second) >= MIN_DISTANCE)


def test_texts_that_read_the_same_count_once() -> None:
    assert similar_copy("New lawn, in stores now.", "  NEW LAWN,  in stores now. ")
    assert similar_copy("New lawn in stores now for summer days",
                        "New lawn in stores now for summer day")
    assert not similar_copy("New lawn in stores now.", "Eid outfits, stitched and ready.")


def test_keys_are_stable_and_separate() -> None:
    job = UUID("11111111-1111-4111-8111-111111111111")
    assert visual_key(job, 2) == f"creative.visual:{job}:2"
    assert copy_credit_key(job) == f"creative.copy_set:{job}"
    assert copy_key(job, 1) == f"creative.copy:{job}:1"
    assert overlay_key(job) == f"creative.overlay:{job}"
    assert len({visual_key(job, 1), visual_key(job, 2), copy_key(job, 1), copy_credit_key(job),
                visual_key(uuid4(), 1)}) == 5
    assert {output_slot(s, a) for s in range(1, 6) for a in (1, 2)} == {
        11, 12, 21, 22, 31, 32, 41, 42, 51, 52}
    seeds = {seed_of(job, s, a) for s in range(1, 6) for a in (1, 2)}
    assert len(seeds) == 10 and all(0 <= seed <= 0x7FFFFFFF for seed in seeds)
    assert seed_of(job, 1, 1) == seed_of(job, 1, 1)


def test_every_failure_has_a_message() -> None:
    assert failure_message(None) is None
    assert failure_message("not_distinct") == FAILURE_MESSAGES["not_distinct"]
    assert failure_message("something_new") == "This could not be generated."
    assert all(text.endswith(".") for text in FAILURE_MESSAGES.values())
