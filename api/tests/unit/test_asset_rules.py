from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.creative.assets import (
    INTENT_TTL,
    MAX_BYTES,
    MAX_INPUT_IMAGES,
    MAX_PIXELS,
    MAX_SIDE,
    MIN_SHORT_SIDE,
    PREVIEW_SIDE,
    REJECTION_MESSAGES,
    AssetKind,
    AssetRefused,
    AssetStatus,
    ContentType,
    CreativeInput,
    InputImage,
    Intent,
    RejectionReason,
    Rendition,
    check_declared,
    check_dimensions,
    check_intent,
    object_key,
    plan_creative_input,
    preview_size,
    sniff,
)

NOW = datetime(2026, 12, 6, 12, tzinfo=UTC)
READY = (AssetKind.PRODUCT, AssetStatus.READY)


def refusal(call: object, *args: object) -> str:
    with pytest.raises(AssetRefused) as caught:
        call(*args)  # type: ignore[operator]
    return caught.value.code


def test_the_first_bytes_decide_the_type() -> None:
    assert sniff(b"\xff\xd8\xff\xe0rest") is ContentType.JPEG
    assert sniff(b"\x89PNG\r\n\x1a\nrest") is ContentType.PNG
    for other in (b"GIF89a", b"RIFF....WEBP", b"<svg xmlns=", b"", b"\x89PNG"):
        assert sniff(other) is None


def test_a_declared_upload_is_refused_before_storage() -> None:
    assert check_declared("image/png", 1) is ContentType.PNG
    assert check_declared("image/jpeg", MAX_BYTES) is ContentType.JPEG
    for content_type in ("image/gif", "image/webp", "image/svg+xml", "IMAGE/PNG", ""):
        assert refusal(check_declared, content_type, 100) == "unsupported_type"
    for size in (0, -1, MAX_BYTES + 1):
        assert refusal(check_declared, "image/png", size) == "too_large"


def test_dimension_limits_on_both_sides() -> None:
    assert check_dimensions(MIN_SHORT_SIDE, MIN_SHORT_SIDE) is None
    assert check_dimensions(MIN_SHORT_SIDE - 1, 4000) is RejectionReason.TOO_SMALL
    assert check_dimensions(4000, MIN_SHORT_SIDE - 1) is RejectionReason.TOO_SMALL
    assert check_dimensions(MAX_SIDE, 4000) is None
    assert check_dimensions(MAX_SIDE + 1, 700) is RejectionReason.TOO_MANY_PIXELS
    assert check_dimensions(8000, 5000) is None
    assert check_dimensions(8000, 5001) is RejectionReason.TOO_MANY_PIXELS
    assert check_dimensions(0, 700) is RejectionReason.CORRUPT
    assert check_dimensions(700, -1) is RejectionReason.CORRUPT


@given(st.integers(-5, 30_000), st.integers(-5, 30_000))
def test_an_accepted_size_is_always_within_every_limit(width: int, height: int) -> None:
    if check_dimensions(width, height) is None:
        assert MIN_SHORT_SIDE <= min(width, height)
        assert max(width, height) <= MAX_SIDE and width * height <= MAX_PIXELS


@given(st.integers(1, MAX_SIDE), st.integers(1, MAX_SIDE))
def test_a_preview_fits_and_never_enlarges(width: int, height: int) -> None:
    small_width, small_height = preview_size(width, height)
    assert 1 <= small_width <= min(width, PREVIEW_SIDE)
    assert 1 <= small_height <= min(height, PREVIEW_SIDE)
    if max(width, height) > PREVIEW_SIDE:
        assert max(small_width, small_height) == PREVIEW_SIDE


def test_paths_come_from_ids_and_the_preview_is_a_jpeg() -> None:
    business, asset = UUID(int=1), UUID(int=2)
    base = f"b/{business}/a/{asset}"
    png, jpeg = ContentType.PNG, ContentType.JPEG
    assert object_key(business, asset, Rendition.ORIGINAL, png) == f"{base}/original.png"
    assert object_key(business, asset, Rendition.CLEAN, jpeg) == f"{base}/clean.jpg"
    assert object_key(business, asset, Rendition.PREVIEW, png) == f"{base}/preview.jpg"
    # Generated images live apart from uploads and have no original.
    made = f"b/{business}/g/{asset}"
    generated = AssetKind.GENERATED
    assert object_key(business, asset, Rendition.CLEAN, png, generated) == f"{made}/clean.png"
    assert object_key(business, asset, Rendition.PREVIEW, png, generated) == (
        f"{made}/preview.jpg")
    assert object_key(business, asset, Rendition.CLEAN, jpeg, AssetKind.MODEL_PHOTO) == (
        f"{base}/clean.jpg")
    with pytest.raises(ValueError, match="no original"):
        object_key(business, asset, Rendition.ORIGINAL, png, generated)


def test_an_intent_completes_once_within_its_window() -> None:
    asset = uuid4()
    live = Intent(asset, NOW + INTENT_TTL, None)
    assert check_intent(live, NOW) is live
    assert refusal(check_intent, None, NOW) == "not_found"
    assert refusal(check_intent, Intent(asset, NOW, None), NOW) == "upload_expired"
    assert refusal(check_intent, Intent(asset, NOW - timedelta(seconds=1), None), NOW) == (
        "upload_expired")
    assert refusal(check_intent, Intent(asset, NOW + INTENT_TTL, NOW), NOW) == "upload_used"


def test_a_creative_input_keeps_the_order_and_one_primary() -> None:
    first, second, third = uuid4(), uuid4(), uuid4()
    known = {first: READY, second: READY, third: READY}
    images = plan_creative_input([second, first, third], first, known)
    assert images == (InputImage(second, 1, False), InputImage(first, 2, True),
                      InputImage(third, 3, False))
    assert CreativeInput(uuid4(), 1, images, NOW).primary == first
    assert CreativeInput(uuid4(), 0, (), None).primary is None


def test_a_creative_input_refuses_bad_lists() -> None:
    ids = [uuid4() for _ in range(MAX_INPUT_IMAGES + 1)]
    known = {asset_id: READY for asset_id in ids}
    assert refusal(plan_creative_input, [], ids[0], known) == "invalid_images"
    assert refusal(plan_creative_input, ids, ids[0], known) == "invalid_images"
    assert refusal(plan_creative_input, [ids[0], ids[0]], ids[0], known) == "invalid_images"
    assert refusal(plan_creative_input, ids[:2], ids[2], known) == "invalid_primary"
    assert len(plan_creative_input(ids[:MAX_INPUT_IMAGES], ids[0], known)) == MAX_INPUT_IMAGES


def test_a_creative_input_needs_the_callers_ready_images() -> None:
    mine, pending, rejected, foreign = uuid4(), uuid4(), uuid4(), uuid4()
    known = {mine: READY, pending: (AssetKind.PRODUCT, AssetStatus.PENDING),
             rejected: (AssetKind.PRODUCT, AssetStatus.REJECTED)}
    # Another business's asset is not in ``known``: it looks exactly like an unknown ID.
    assert refusal(plan_creative_input, [mine, foreign], mine, known) == "not_found"
    assert refusal(plan_creative_input, [mine, pending], mine, known) == "asset_not_ready"
    assert refusal(plan_creative_input, [rejected], rejected, known) == "asset_not_ready"


def test_every_rejection_has_a_message() -> None:
    assert set(REJECTION_MESSAGES) == set(RejectionReason)
