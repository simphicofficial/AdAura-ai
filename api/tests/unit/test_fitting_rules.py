from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.creative.fitting import (
    ON_MODEL,
    PRODUCT_ONLY,
    Decision,
    Fitting,
    FittingRefused,
    FittingStatus,
    current_fingerprint,
    decide,
    fitting_fingerprint,
    readiness,
    request_fitting,
    stale_fittings,
    superseded_by_acceptance,
)
from adaura.domain.creative.models import FashionModel, ModelSource, ModelStatus

NOW = datetime(2026, 12, 7, 12, tzinfo=UTC)
CAMPAIGN = uuid4()


def model(status: ModelStatus = ModelStatus.READY, *, archived: bool = False) -> FashionModel:
    ready = status is ModelStatus.READY
    return FashionModel(
        id=uuid4(), display_name="Ayesha", source=ModelSource.UPLOADED, status=status,
        asset_id=uuid4() if ready else None, description=None, failure_code=None, job_id=None,
        archived_at=NOW if archived else None, revision=1, created_at=NOW,
    )


def fitting(status: FittingStatus, fingerprint: str, model_id: UUID | None = None) -> Fitting:
    return Fitting(
        id=uuid4(), campaign_id=CAMPAIGN, model_id=model_id or uuid4(),
        product_asset_id=uuid4(), input_fingerprint=fingerprint, status=status,
        result_asset_id=None, failure_code=None, job_id=uuid4(), decided_by=None,
        decided_at=None, revision=1, created_at=NOW,
    )


def refused(call: object, *args: object, **kwargs: object) -> FittingRefused:
    with pytest.raises(FittingRefused) as caught:
        call(*args, **kwargs)  # type: ignore[operator]
    return caught.value


def test_the_fingerprint_names_all_three_inputs() -> None:
    a, b, c = uuid4(), uuid4(), uuid4()
    base = fitting_fingerprint(a, b, c)
    assert len(base) == 64 and base == fitting_fingerprint(a, b, c)
    assert len({base, fitting_fingerprint(uuid4(), b, c), fitting_fingerprint(a, uuid4(), c),
                fitting_fingerprint(a, b, uuid4()), fitting_fingerprint(a, c, b)}) == 5


def test_there_is_no_current_fingerprint_without_a_usable_model_and_a_main_image() -> None:
    usable, image = model(), uuid4()
    assert current_fingerprint(usable, image) == fitting_fingerprint(
        usable.id, usable.asset_id, image)  # type: ignore[arg-type]
    assert current_fingerprint(None, image) is None
    assert current_fingerprint(usable, None) is None
    assert current_fingerprint(model(archived=True), image) is None
    assert current_fingerprint(model(ModelStatus.GENERATING), image) is None


def test_a_product_only_campaign_is_always_ready_for_this_step() -> None:
    assert readiness(PRODUCT_ONLY, None, None, []) .ready
    assert readiness(PRODUCT_ONLY, None, None, []).missing == ()


def test_an_on_model_campaign_reports_what_is_missing() -> None:
    usable, image = model(), uuid4()
    assert readiness(ON_MODEL, None, None, []).missing == ("model", "product_image", "fitting")
    assert readiness(ON_MODEL, usable, None, []).missing == ("product_image", "fitting")
    assert readiness(ON_MODEL, None, image, []).missing == ("model", "fitting")
    assert readiness(ON_MODEL, model(archived=True), image, []).missing == ("model", "fitting")
    assert readiness(ON_MODEL, usable, image, []).missing == ("fitting",)


def test_only_an_accepted_fitting_of_the_current_inputs_makes_it_ready() -> None:
    usable, image = model(), uuid4()
    fingerprint = current_fingerprint(usable, image)
    assert fingerprint is not None
    accepted = fitting(FittingStatus.ACCEPTED, fingerprint)
    ready = readiness(ON_MODEL, usable, image, [accepted])
    assert ready.ready and ready.missing == () and ready.accepted_fitting_id == accepted.id
    for status in FittingStatus:
        if status is not FittingStatus.ACCEPTED:
            assert readiness(ON_MODEL, usable, image, [fitting(status, fingerprint)]).missing \
                == ("fitting",)
    # Accepted for other inputs: the main image changed since.
    assert not readiness(ON_MODEL, usable, uuid4(), [accepted]).ready
    # Accepted, but the model was archived since.
    assert not readiness(ON_MODEL, None, image, [accepted]).ready


@given(mode=st.sampled_from([ON_MODEL, PRODUCT_ONLY]), has_model=st.booleans(),
       archived=st.booleans(), has_image=st.booleans(),
       statuses=st.lists(st.tuples(st.sampled_from(list(FittingStatus)), st.booleans()),
                         max_size=6))
def test_readiness_never_claims_ready_without_a_matching_accepted_fitting(
    mode: str, has_model: bool, archived: bool, has_image: bool,
    statuses: list[tuple[FittingStatus, bool]],
) -> None:
    chosen = model(archived=archived) if has_model else None
    image = uuid4() if has_image else None
    fingerprint = current_fingerprint(chosen, image)
    fittings = [fitting(status, fingerprint if matches and fingerprint else "0" * 64)
                for status, matches in statuses]
    result = readiness(mode, chosen, image, fittings)
    if mode == PRODUCT_ONLY:
        assert result.ready and result.missing == ()
        return
    matching = [f for f in fittings if f.status is FittingStatus.ACCEPTED
                and fingerprint is not None and f.input_fingerprint == fingerprint]
    assert result.ready == bool(matching)
    assert result.ready == (result.missing == ())
    if result.ready:
        assert result.accepted_fitting_id in {f.id for f in matching}
    else:
        assert result.missing[-1] == "fitting"
        assert ("model" in result.missing) == (chosen is None or not chosen.usable)
        assert ("product_image" in result.missing) == (image is None)


def test_a_fitting_request_returns_the_fingerprint_to_generate() -> None:
    usable, image = model(), uuid4()
    assert request_fitting(ON_MODEL, True, usable, image, []) == current_fingerprint(
        usable, image)
    # Earlier results do not block a new request.
    done = [fitting(status, "0" * 64) for status in FittingStatus
            if status is not FittingStatus.GENERATING]
    assert request_fitting(ON_MODEL, True, usable, image, done)


def test_a_fitting_request_is_refused_with_the_reason() -> None:
    usable, image = model(), uuid4()
    assert refused(request_fitting, ON_MODEL, False, usable, image, []).code == "content_locked"
    assert refused(request_fitting, PRODUCT_ONLY, True, usable, image, []).code == "not_on_model"
    missing = refused(request_fitting, ON_MODEL, True, None, None, [])
    assert (missing.code, missing.missing) == ("fitting_inputs_missing",
                                               ("model", "product_image"))
    assert refused(request_fitting, ON_MODEL, True, model(archived=True), image,
                   []).missing == ("model",)
    assert refused(request_fitting, ON_MODEL, True, usable, None, []).missing == \
        ("product_image",)
    running = [fitting(FittingStatus.GENERATING, "0" * 64)]
    assert refused(request_fitting, ON_MODEL, True, usable, image, running).code == \
        "fitting_in_progress"


def test_a_generated_fitting_is_decided_once() -> None:
    generated = FittingStatus.GENERATED
    assert decide(generated, Decision.ACCEPTED, is_current=True) is FittingStatus.ACCEPTED
    assert decide(generated, Decision.REJECTED, is_current=True) is FittingStatus.REJECTED
    # A stale result can still be rejected, never accepted.
    assert decide(generated, Decision.REJECTED, is_current=False) is FittingStatus.REJECTED
    assert refused(decide, generated, Decision.ACCEPTED, is_current=False).code == "fitting_stale"
    for decided in (FittingStatus.ACCEPTED, FittingStatus.REJECTED):
        for decision in Decision:
            assert refused(decide, decided, decision, is_current=True).code == "already_decided"
    assert refused(decide, FittingStatus.SUPERSEDED, Decision.ACCEPTED,
                   is_current=True).code == "fitting_stale"
    for status in (FittingStatus.GENERATING, FittingStatus.FAILED):
        assert refused(decide, status, Decision.ACCEPTED, is_current=True).code == "not_decidable"


def test_fittings_that_no_longer_match_are_superseded() -> None:
    current = "a" * 64
    keep = [fitting(FittingStatus.ACCEPTED, current), fitting(FittingStatus.GENERATED, current)]
    stale = [fitting(FittingStatus.ACCEPTED, "b" * 64), fitting(FittingStatus.GENERATED, "c" * 64)]
    untouched = [fitting(status, "d" * 64) for status in (
        FittingStatus.GENERATING, FittingStatus.REJECTED, FittingStatus.SUPERSEDED,
        FittingStatus.FAILED)]
    everything = [*keep, *stale, *untouched]
    assert set(stale_fittings(everything, current)) == {f.id for f in stale}
    # No usable inputs at all (mode switched, model archived): every live fitting is stale.
    assert set(stale_fittings(everything, None)) == {f.id for f in (*keep, *stale)}


def test_accepting_a_fitting_replaces_the_earlier_accepted_one() -> None:
    earlier = fitting(FittingStatus.ACCEPTED, "a" * 64)
    chosen = fitting(FittingStatus.GENERATED, "a" * 64)
    other = fitting(FittingStatus.GENERATED, "a" * 64)
    assert superseded_by_acceptance([earlier, chosen, other], chosen.id) == (earlier.id,)
    assert superseded_by_acceptance([chosen], chosen.id) == ()
