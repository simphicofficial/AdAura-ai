"""The checks every uploaded image passes before anything else uses it (FR-040, D32)."""

import hashlib
import io
import struct
import zlib
from typing import Any

import pytest
from PIL import Image, PngImagePlugin

from adaura.adapters.image_processing import ImageChecker, Processed, Rejected, process_upload
from adaura.domain.creative.assets import MAX_BYTES, PREVIEW_SIDE, ContentType, RejectionReason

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
