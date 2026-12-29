"""The checks every uploaded image passes before anything else uses it (FR-040, D32)."""

import hashlib
import io
import struct
import zlib
from typing import Any

import pytest
from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

from adaura.adapters import image_processing
from adaura.adapters.image_processing import (
    LATIN_FONT,
    URDU_FONT,
    WORKING_SIDE,
    ImageChecker,
    OverlayTooLong,
    Processed,
    Rejected,
    ShapingUnavailable,
    difference,
    draw_overlays,
    fit_to_feed,
    main_colour,
    perceptual_hash,
    process_upload,
    render,
    shaping_available,
    working_copy,
)
from adaura.domain.creative.assets import MAX_BYTES, PREVIEW_SIDE, ContentType, RejectionReason
from adaura.domain.creative.format_rules import check_image
from adaura.domain.creative.generation import MIN_DISTANCE, hamming
from adaura.domain.creative.overlays import Overlay, OverlayKind, Spot, box
from adaura.domain.creative.studio import MIN_CHANGE

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def encode(image: Image.Image, fmt: str, **options: Any) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format=fmt, **options)
    return buffer.getvalue()


def accepted(data: bytes) -> Processed:
    result = process_upload(data)
    assert isinstance(result, Processed), result
    return result


def reason(data: bytes) -> RejectionReason:
    result = process_upload(data)
    assert isinstance(result, Rejected), result
    return result.reason


def opened(data: bytes) -> Image.Image:
    image = Image.open(io.BytesIO(data))
    image.load()
    return image


def png_claiming(width: int, height: int) -> bytes:
    """A tiny file whose header declares a huge image."""

    def chunk(kind: bytes, body: bytes) -> bytes:
        return (struct.pack(">I", len(body)) + kind + body
                + struct.pack(">I", zlib.crc32(kind + body)))

    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(b"\x00" * 64)) + chunk(b"IEND", b""))


def test_a_jpeg_is_reencoded_with_its_facts_recorded() -> None:
    data = encode(Image.new("RGB", (800, 1200), (200, 10, 10)), "JPEG")
    result = accepted(data)
    assert result.content_type is ContentType.JPEG
    assert (result.width, result.height) == (800, 1200)
    assert result.sha256 == hashlib.sha256(result.clean).hexdigest()
    assert result.original_sha256 == hashlib.sha256(data).hexdigest()
    clean, preview = opened(result.clean), opened(result.preview)
    assert clean.format == "JPEG" and clean.size == (800, 1200) and clean.mode == "RGB"
    assert preview.format == "JPEG" and preview.size == (683, PREVIEW_SIDE)


def test_the_same_file_always_gives_the_same_copy() -> None:
    data = encode(Image.new("RGB", (700, 900), (1, 2, 3)), "PNG")
    assert accepted(data).sha256 == accepted(data).sha256


def test_exif_orientation_is_applied_and_all_metadata_is_dropped() -> None:
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 90 degrees to display
    exif[0x010F] = "CameraCo"
    exif[0x8825] = {1: "N", 2: (33.0, 41.0, 0.0), 3: "E", 4: (73.0, 2.0, 0.0)}
    data = encode(Image.new("RGB", (1200, 800), (9, 90, 200)), "JPEG", exif=exif.tobytes())
    assert b"CameraCo" in data and 0x8825 in opened(data).getexif()

    result = accepted(data)
    assert (result.width, result.height) == (800, 1200)
    for copy in (result.clean, result.preview):
        assert b"CameraCo" not in copy and b"Exif" not in copy
        assert len(opened(copy).getexif()) == 0


def test_png_text_and_xmp_chunks_are_dropped() -> None:
    notes = PngImagePlugin.PngInfo()
    notes.add_text("Comment", "secret-note")
    notes.add_text("XML:com.adobe.xmp", "<x:xmpmeta>secret-xmp</x:xmpmeta>")
    data = encode(Image.new("RGB", (700, 700), (1, 2, 3)), "PNG", pnginfo=notes)
    assert b"secret-note" in data
    result = accepted(data)
    assert b"secret-note" not in result.clean and b"secret-xmp" not in result.clean
    assert opened(result.clean).info == {}


def test_png_transparency_is_kept_and_the_preview_is_flattened_to_white() -> None:
    result = accepted(encode(Image.new("RGBA", (900, 700), (0, 200, 10, 0)), "PNG"))
    assert result.content_type is ContentType.PNG and opened(result.clean).mode == "RGBA"
    preview = opened(result.preview)
    assert preview.mode == "RGB" and preview.getpixel((0, 0)) == (255, 255, 255)

    palette = Image.new("P", (700, 700), 1)
    palette.putpalette([0, 0, 0, 255, 0, 0] + [0] * 750)
    assert opened(accepted(encode(palette, "PNG", transparency=0)).clean).mode == "RGBA"
    assert opened(accepted(encode(Image.new("LA", (700, 700), (9, 5)), "PNG")).clean).mode == (
        "RGBA")


@pytest.mark.parametrize(("mode", "fill", "fmt", "pixel"), [
    ("CMYK", (0, 255, 255, 0), "JPEG", None),
    ("L", 100, "PNG", (100, 100, 100)),
    ("1", 1, "PNG", (255, 255, 255)),
    # 16-bit grey is scaled, not clipped to white.
    ("I;16", 40_000, "PNG", (156, 156, 156)),
])
def test_other_colour_modes_become_eight_bit_rgb(
    mode: str, fill: Any, fmt: str, pixel: tuple[int, int, int] | None
) -> None:
    clean = opened(accepted(encode(Image.new(mode, (700, 700), fill), fmt)).clean)
    assert clean.mode == "RGB"
    if pixel is not None:
        assert clean.getpixel((0, 0)) == pixel


def test_an_embedded_colour_profile_is_converted_or_dropped() -> None:
    from PIL import ImageCms

    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    data = encode(Image.new("RGB", (700, 700), (10, 120, 240)), "JPEG", icc_profile=profile)
    assert "icc_profile" not in opened(accepted(data).clean).info
    broken = encode(Image.new("RGB", (700, 700), (10, 120, 240)), "PNG", icc_profile=b"not-icc")
    assert "icc_profile" not in opened(accepted(broken).clean).info


def test_the_bytes_decide_the_type_not_the_name() -> None:
    assert accepted(encode(Image.new("RGB", (700, 700)), "PNG")).content_type is ContentType.PNG
    for fmt in ("GIF", "WEBP", "BMP", "TIFF"):
        assert reason(encode(Image.new("RGB", (700, 700)), fmt)) is (
            RejectionReason.UNSUPPORTED_TYPE)
    assert reason(b"<svg xmlns='http://www.w3.org/2000/svg'/>") is (
        RejectionReason.UNSUPPORTED_TYPE)
    assert reason(b"") is RejectionReason.UNSUPPORTED_TYPE


def test_small_images_are_refused() -> None:
    assert reason(encode(Image.new("RGB", (599, 2000)), "PNG")) is RejectionReason.TOO_SMALL
    assert reason(encode(Image.new("RGB", (2000, 599)), "JPEG")) is RejectionReason.TOO_SMALL


@pytest.mark.parametrize(("width", "height"), [
    (20_000, 20_000),  # past Pillow's hard limit
    (7_000, 7_000),    # past ours, inside Pillow's warning band
    (10_001, 700),     # one side too long
])
def test_a_small_file_that_declares_a_huge_image_is_refused_before_decoding(
    width: int, height: int
) -> None:
    bomb = png_claiming(width, height)
    assert len(bomb) < 200
    assert reason(bomb) is RejectionReason.TOO_MANY_PIXELS


def test_damaged_files_are_corrupt() -> None:
    jpeg = encode(Image.new("RGB", (800, 800), (5, 5, 5)), "JPEG")
    assert reason(jpeg[: len(jpeg) // 2]) is RejectionReason.CORRUPT
    assert reason(b"\x89PNG\r\n\x1a\n" + b"x" * 100) is RejectionReason.CORRUPT
    assert reason(b"\xff\xd8\xff" + b"\x00" * 100) is RejectionReason.CORRUPT
    # The header is fine but the pixel data is missing.
    assert reason(png_claiming(6_000, 6_000)) is RejectionReason.CORRUPT


def test_a_file_over_the_size_limit_is_refused_without_decoding() -> None:
    assert reason(b"\xff\xd8\xff" + b"\x00" * MAX_BYTES) is RejectionReason.TOO_LARGE


def test_a_copy_that_cannot_fit_the_size_limit_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    noisy = encode(Image.effect_noise((700, 700), 90).convert("RGB"), "PNG")
    monkeypatch.setattr("adaura.adapters.image_processing.MAX_BYTES", len(noisy))
    # The upload itself is within the limit; its re-encoded copy at both levels is not.
    monkeypatch.setattr("adaura.adapters.image_processing._encode", lambda pixels, kind: None)
    assert reason(noisy) is RejectionReason.TOO_LARGE


def test_png_noise_that_stays_over_the_limit_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from adaura.adapters import image_processing

    noisy = Image.effect_noise((700, 700), 90).convert("RGB")
    monkeypatch.setattr(image_processing, "MAX_BYTES", 1_000)
    assert image_processing._encode(noisy, ContentType.PNG) is None
    assert image_processing._encode(noisy, ContentType.JPEG) is None


def test_a_jpeg_drops_quality_to_fit(monkeypatch: pytest.MonkeyPatch) -> None:
    noisy = Image.effect_noise((700, 700), 90).convert("RGB")
    data = encode(noisy, "JPEG", quality=70)
    at_92 = len(encode(noisy, "JPEG", quality=92, optimize=True))
    monkeypatch.setattr("adaura.adapters.image_processing.MAX_BYTES", at_92 - 1)
    result = accepted(data)
    assert len(result.clean) < at_92


async def test_the_checker_runs_off_the_loop_and_limits_concurrency(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import asyncio
    import threading

    running = 0
    peak = 0
    lock = threading.Lock()
    main = threading.get_ident()
    threads: set[int] = set()

    def slow(data: bytes) -> Rejected:
        nonlocal running, peak
        with lock:
            running += 1
            peak = max(peak, running)
            threads.add(threading.get_ident())
        threading.Event().wait(0.05)
        with lock:
            running -= 1
        return Rejected(RejectionReason.CORRUPT)

    monkeypatch.setattr("adaura.adapters.image_processing.process_upload", slow)
    checker = ImageChecker(concurrency=2)
    results = await asyncio.gather(*(checker.check(b"x") for _ in range(6)))
    assert len(results) == 6 and peak == 2 and main not in threads


# Generated visuals (FR-046, FR-050, D33, D34) ---------------------------------------------


def scene(size: tuple[int, int], seed: int = 0) -> Processed:
    """A checked picture with enough structure for its hash to mean something."""
    image = Image.new("RGB", size, (30 + seed * 40, 90, 160))
    draw = ImageDraw.Draw(image)
    step = size[0] // 8
    for index in range(8):
        shade = (index * 31 + seed * 97) % 256
        draw.rectangle((index * step, 0, (index + 1) * step, size[1] // (2 + (index + seed) % 3)),
                       fill=(shade, 255 - shade, (shade * 3) % 256))
    return accepted(encode(image, "PNG"))


def test_a_working_copy_is_a_bounded_jpeg() -> None:
    big = encode(Image.new("RGB", (4096, 3072), "teal"), "PNG")
    data, content_type = working_copy(big)
    assert content_type == "image/jpeg" and opened(data).size == (WORKING_SIDE, 1536)
    small = encode(Image.new("RGBA", (800, 1000), (10, 20, 30, 0)), "PNG")
    reduced = opened(working_copy(small)[0])
    assert reduced.size == (800, 1000) and reduced.mode == "RGB"
    assert reduced.getpixel((0, 0)) == (255, 255, 255)  # transparency is flattened to white


def test_the_main_colour_is_the_products_and_not_the_backdrops() -> None:
    photo = Image.new("RGB", (800, 1000), "#EFE9DF")
    draw = ImageDraw.Draw(photo)
    draw.rectangle((200, 150, 600, 900), fill="#193725")
    draw.rectangle((200, 150, 600, 220), fill="#C9A227")  # an embroidered border
    found = main_colour(encode(photo, "PNG"))
    assert found is not None
    want, got = [[int(code[i:i + 2], 16) for i in (1, 3, 5)] for code in ("#193725", found)]
    assert all(abs(a - b) <= 4 for a, b in zip(want, got, strict=True))


def test_a_photo_that_does_not_say_its_colour_clearly_gives_none() -> None:
    empty = Image.new("RGB", (400, 500), "white")
    pale = empty.copy()
    ImageDraw.Draw(pale).rectangle((100, 100, 300, 400), fill="#F4F2EE")
    striped = empty.copy()
    for at, fill in enumerate(("red", "blue", "green", "black", "orange", "purple")):
        ImageDraw.Draw(striped).rectangle((100, 100 + at * 50, 300, 150 + at * 50), fill=fill)
    busy = opened(scene((800, 1000)).clean)
    for photo in (empty, pale, striped, busy):
        assert main_colour(encode(photo.convert("RGB"), "PNG")) is None


def test_pictures_that_look_alike_hash_alike() -> None:
    first, other = scene((1080, 1350)), scene((1080, 1350), seed=2)
    again = perceptual_hash(encode(opened(first.clean).resize((540, 675)), "JPEG", quality=70))
    assert len(perceptual_hash(first.clean)) == 16
    assert hamming(perceptual_hash(first.clean), again) <= 4
    assert hamming(perceptual_hash(first.clean), perceptual_hash(other.clean)) >= 10


@pytest.mark.parametrize(("size", "aspect", "action", "out"), [
    ((1080, 1080), "1:1", "none", (1080, 1080)),
    ((1080, 1350), "4:5", "none", (1080, 1350)),
    ((1024, 1280), "4:5", "resize", (1080, 1350)),
    ((2048, 2048), "1:1", "resize", (1080, 1080)),
    ((1100, 1000), "1:1", "crop", (1080, 1080)),
    ((1300, 1000), "1:1", "pad", (1080, 1080)),
])
def test_one_repair_brings_a_picture_to_a_feed_size(
        size: tuple[int, int], aspect: str, action: str, out: tuple[int, int]) -> None:
    source = scene(size)
    visual = fit_to_feed(source, "#B5179E")
    assert visual is not None
    assert (visual.aspect, visual.action) == (aspect, action)
    assert (visual.image.width, visual.image.height) == out == opened(visual.image.clean).size
    assert check_image(visual.image.width, visual.image.height) == []
    assert len(visual.phash) == 16
    if action == "none":
        assert visual.image is source
    else:
        assert visual.image.sha256 != source.sha256
        assert max(opened(visual.image.preview).size) <= PREVIEW_SIDE


def test_padding_uses_the_brand_colour_and_white_without_one() -> None:
    source = scene((1300, 1000))
    branded = fit_to_feed(source, "#B5179E")
    plain = fit_to_feed(source, None)
    assert branded is not None and plain is not None
    assert opened(branded.image.clean).getpixel((540, 5)) == (181, 23, 158)
    assert opened(plain.image.clean).getpixel((540, 5)) == (255, 255, 255)


def test_a_picture_that_cannot_reach_a_feed_size_is_blocked() -> None:
    assert fit_to_feed(scene((1920, 1080))) is None


OFFER = Overlay(OverlayKind.LIMITED_OFFER, "Limited offer")
DISCOUNT = Overlay(OverlayKind.DISCOUNT, "20% OFF")
CTA = Overlay(OverlayKind.CTA, "Shop Now")


def test_overlays_are_drawn_in_their_boxes_in_the_brand_colour() -> None:
    base = scene((1080, 1350)).clean
    drawn = draw_overlays(base, (DISCOUNT, OFFER, CTA), "#B5179E")
    before, after = opened(base).convert("RGB"), opened(drawn.clean).convert("RGB")
    assert (drawn.width, drawn.height) == (1080, 1350) and drawn.content_type is ContentType.PNG
    for kind in (OverlayKind.DISCOUNT, OverlayKind.LIMITED_OFFER, OverlayKind.CTA):
        left, top, right, bottom = box(kind, 1080, 1350)
        # Just inside the left edge, mid-height: the fill, clear of the centred letters.
        assert after.getpixel((left + 12, (top + bottom) // 2)) == (181, 23, 158)
        region = after.crop((left, top, right, bottom))
        assert (255, 255, 255) in {colour for _, colour in region.getcolors(1 << 20)}
    # Outside the three boxes nothing changed.
    assert after.getpixel((540, 675)) == before.getpixel((540, 675))
    assert after.getpixel((5, 1340)) == before.getpixel((5, 1340))
    assert drawn.sha256 != hashlib.sha256(base).hexdigest()


@pytest.mark.parametrize("spot", list(Spot))
def test_a_message_is_drawn_at_its_place_as_wide_as_its_words(spot: Spot) -> None:
    base = scene((1080, 1350)).clean
    drawn = draw_overlays(base, (Overlay(OverlayKind.MESSAGE, "Winter", spot),), "#B5179E")
    after = opened(drawn.clean).convert("RGB")
    left, top, right, bottom = box(OverlayKind.MESSAGE, 1080, 1350, spot)
    line = (bottom - top) // 4  # the middle of one line, of the two a message may take
    middle = {Spot.TOP_LEFT: top + line, Spot.CENTRE: (top + bottom) // 2}.get(
        spot, bottom - line)
    filled = [x for x in range(1080) if after.getpixel((x, middle)) == (181, 23, 158)]
    assert left <= filled[0] and filled[-1] <= right
    assert filled[-1] - filled[0] < (right - left) * 0.6, "a short text has a short label"
    if spot is Spot.CENTRE:
        assert abs((filled[0] + filled[-1]) / 2 - 540) < 3
    else:
        assert filled[0] - left < 3


def test_a_long_message_takes_two_lines_instead_of_being_refused() -> None:
    base = scene((1080, 1350)).clean
    long = "WINTER SALE ON EVERY EMBROIDERED SUIT IN OUR SHOP TODAY"
    drawn = draw_overlays(base, (Overlay(OverlayKind.MESSAGE, long, Spot.TOP_LEFT),), "#B5179E")
    after = opened(drawn.clean).convert("RGB")
    left, top, _, bottom = box(OverlayKind.MESSAGE, 1080, 1350, Spot.TOP_LEFT)
    for y in (top + (bottom - top) // 4, bottom - (bottom - top) // 4):
        assert after.getpixel((left + 12, y)) == (181, 23, 158)
    with pytest.raises(OverlayTooLong):
        draw_overlays(base, (Overlay(OverlayKind.MESSAGE, "W" * 55, Spot.CENTRE),), None)


def test_drawing_is_deterministic_and_leaves_the_source_alone() -> None:
    base = scene((1080, 1080)).clean
    copy = bytes(base)
    assert draw_overlays(base, (CTA,), None).sha256 == draw_overlays(base, (CTA,), None).sha256
    assert base == copy
    assert draw_overlays(base, (), None).width == 1080  # nothing to draw is not an error


def test_long_text_shrinks_and_then_is_refused() -> None:
    base = scene((1080, 1080)).clean
    assert draw_overlays(base, (Overlay(OverlayKind.DISCOUNT, "Flat 30% off"),), None)
    with pytest.raises(OverlayTooLong):
        draw_overlays(base, (Overlay(OverlayKind.DISCOUNT, "W" * 40),), None)


def test_overlays_are_only_drawn_on_a_feed_size_picture() -> None:
    with pytest.raises(ValueError, match="Feed-size"):
        draw_overlays(scene((1024, 1280)).clean, (CTA,), None)


URDU = Overlay(OverlayKind.LIMITED_OFFER, "صرف اس ہفتے")


def test_urdu_is_never_drawn_without_shaping(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(image_processing, "shaping_available", lambda: False)
    with pytest.raises(ShapingUnavailable):
        draw_overlays(scene((1080, 1080)).clean, (URDU,), None)


@pytest.mark.skipif(not shaping_available(), reason="Pillow was built without Raqm")
def test_urdu_is_shaped_right_to_left_in_the_nastaliq_font() -> None:
    base = scene((1080, 1080)).clean
    drawn = opened(draw_overlays(base, (URDU,), "#000000").clean).convert("RGB")
    left, top, right, bottom = box(OverlayKind.LIMITED_OFFER, 1080, 1080)
    region = drawn.crop((left, top, right, bottom))
    white = sum(count for count, colour in region.getcolors(1 << 20) if colour == (255, 255, 255))
    assert white > 200  # letters were drawn
    # Shaped text is joined: far narrower than the same letters drawn one by one.
    font = ImageFont.truetype(str(URDU_FONT), 40, layout_engine=ImageFont.Layout.RAQM)
    plain = ImageFont.truetype(str(URDU_FONT), 40, layout_engine=ImageFont.Layout.BASIC)
    assert font.getlength(URDU.text, direction="rtl", language="ur") \
        < plain.getlength(URDU.text)


def test_the_bundled_fonts_are_present_and_licensed() -> None:
    assert LATIN_FONT.is_file() and URDU_FONT.is_file()
    assert any(LATIN_FONT.parent.glob("*OFL*")) or any(LATIN_FONT.parent.glob("*LICENSE*"))


async def test_the_checker_runs_any_image_work_off_the_loop() -> None:
    checker = ImageChecker(1)
    assert await checker.run(perceptual_hash, scene((1080, 1080)).clean) \
        == perceptual_hash(scene((1080, 1080)).clean)


# Drawing a picture again from its source (P3.4) ---------------------------------------------


def test_a_crop_is_cut_before_the_overlays_are_drawn() -> None:
    base = scene((1080, 1350)).clean
    window = (0, 270, 1080, 1350)
    drawn = render(base, window, (CTA,), "#B5179E")
    assert (drawn.width, drawn.height) == (1080, 1080) and check_image(1080, 1080) == []
    after, before = opened(drawn.clean).convert("RGB"), opened(base).convert("RGB")
    left, top, right, bottom = box(OverlayKind.CTA, 1080, 1080)
    # The overlay sits in the box of the cropped picture, not cut through by the window.
    assert after.getpixel((left + 12, (top + bottom) // 2)) == (181, 23, 158)
    assert after.getpixel((5, 5)) == before.getpixel((5, 275))
    plain = render(base, window, (), None)
    assert opened(plain.clean).convert("RGB").getpixel((540, 1000)) == before.getpixel(
        (540, 1270))


def test_rendering_the_whole_picture_is_what_drawing_overlays_always_did() -> None:
    base = scene((1080, 1350)).clean
    assert render(base, None, (DISCOUNT,), None).sha256 == draw_overlays(
        base, (DISCOUNT,), None).sha256


def test_a_crop_that_does_not_leave_a_feed_size_is_not_drawn() -> None:
    with pytest.raises(ValueError, match="Feed-size"):
        render(scene((1080, 1350)).clean, (0, 0, 1000, 1000), (), None)


def test_the_difference_sees_an_even_change_that_the_hash_misses() -> None:
    base = scene((1080, 1350))
    darker = accepted(encode(opened(base.clean).convert("RGB").point(lambda v: v * 0.85), "PNG"))
    other = scene((1080, 1350), seed=2)
    assert difference(base.clean, base.clean) == 0.0
    assert difference(base.clean, base.preview) < MIN_CHANGE  # re-encoding is not a change
    assert MIN_CHANGE < difference(base.clean, darker.clean) < difference(base.clean,
                                                                         other.clean)
    assert hamming(perceptual_hash(base.clean), perceptual_hash(darker.clean)) < MIN_DISTANCE
