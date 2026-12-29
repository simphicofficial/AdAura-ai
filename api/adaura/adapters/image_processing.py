"""Check an uploaded image and write the copies the product uses (FR-040, D32).

Image parsing is an attack surface, so it runs only in workers and trusts nothing but the
bytes: the type comes from the first bytes, the size from the header before any decoding, and
Pillow's own pixel limit stops a decompression bomb. A file that passes is re-encoded, which
drops EXIF, GPS, XMP, colour profiles and text chunks, and the original is never served.

``process_upload`` is CPU-bound and synchronous. ``ImageChecker`` runs it in a thread and
limits how many run at once, because one decoded 40-megapixel image needs over 100 MB.
"""

import asyncio
import hashlib
import io
import warnings
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from statistics import median
from typing import Any, TypeVar

from PIL import (
    Image,
    ImageChops,
    ImageCms,
    ImageDraw,
    ImageFont,
    ImageOps,
    ImageStat,
    features,
)

from adaura.domain.creative.assets import (
    MAX_BYTES,
    MAX_PIXELS,
    ContentType,
    RejectionReason,
    check_dimensions,
    preview_size,
    sniff,
)
from adaura.domain.creative.format_rules import SIZES
from adaura.domain.creative.overlays import (
    FONT_SHARE,
    MIN_FONT_SHARE,
    Overlay,
    OverlayKind,
    Spot,
    box,
    colours,
    needs_shaping,
    parse_colour,
)
from adaura.domain.creative.repair import plan_fit

T = TypeVar("T")

# Pillow warns above this many pixels and refuses above twice as many; both are refusals here.
Image.MAX_IMAGE_PIXELS = MAX_PIXELS

_FORMATS = {ContentType.JPEG: "JPEG", ContentType.PNG: "PNG"}
_JPEG_QUALITIES = (92, 85, 75)
_PREVIEW_QUALITY = 85


@dataclass(frozen=True)
class Processed:
    content_type: ContentType
    clean: bytes
    preview: bytes
    width: int
    height: int
    sha256: str
    original_sha256: str


@dataclass(frozen=True)
class Rejected:
    reason: RejectionReason


def _to_eight_bit(image: Image.Image) -> Image.Image:
    """Scale 16-bit grey samples to 8 bits. A plain conversion would clip them to white."""
    if image.mode == "I" or image.mode.startswith("I;16"):
        return image.point(lambda value: value * (1 / 256)).convert("L")
    return image


def _to_srgb(image: Image.Image) -> Image.Image:
    """Convert an embedded colour profile to sRGB so colours survive losing the profile. A
    profile that cannot be applied is dropped; the pixels are then read as sRGB."""
    profile = image.info.get("icc_profile")
    if not profile or image.mode not in ("RGB", "RGBA", "CMYK"):
        return image
    try:
        converted = ImageCms.profileToProfile(
            image, ImageCms.ImageCmsProfile(io.BytesIO(profile)),
            ImageCms.createProfile("sRGB"),
            outputMode="RGBA" if image.mode == "RGBA" else "RGB",
        )
    except (ImageCms.PyCMSError, OSError, ValueError, TypeError):
        return image
    return converted if converted is not None else image


def _has_alpha(image: Image.Image) -> bool:
    return image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info


def _encode(pixels: Image.Image, content_type: ContentType) -> bytes | None:
    """The clean copy, or None when it cannot be stored within the size limit."""
    if content_type is ContentType.PNG:
        attempts: tuple[dict[str, int], ...] = ({"compress_level": 6}, {"compress_level": 9})
    else:
        attempts = tuple({"quality": quality, "optimize": 1} for quality in _JPEG_QUALITIES)
    for options in attempts:
        buffer = io.BytesIO()
        pixels.save(buffer, format=_FORMATS[content_type], **options)
        if buffer.tell() <= MAX_BYTES:
            return buffer.getvalue()
    return None


def _preview(pixels: Image.Image) -> bytes:
    small = pixels.resize(preview_size(*pixels.size), Image.Resampling.LANCZOS)
    if small.mode == "RGBA":
        flat = Image.new("RGB", small.size, (255, 255, 255))
        flat.paste(small, mask=small.getchannel("A"))
        small = flat
    buffer = io.BytesIO()
    small.save(buffer, format="JPEG", quality=_PREVIEW_QUALITY, optimize=True)
    return buffer.getvalue()


def process_upload(data: bytes) -> Processed | Rejected:
    """Decide one uploaded file. Never raises for bad input: every bad file has a reason."""
    if len(data) > MAX_BYTES:
        return Rejected(RejectionReason.TOO_LARGE)
    content_type = sniff(data[:16])
    if content_type is None:
        return Rejected(RejectionReason.UNSUPPORTED_TYPE)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            image = Image.open(io.BytesIO(data), formats=[_FORMATS[content_type]])
            refusal = check_dimensions(*image.size)
            if refusal is not None:
                return Rejected(refusal)
            image.load()
            upright = ImageOps.exif_transpose(image)
            pixels = _to_srgb(_to_eight_bit(upright))
            keep_alpha = content_type is ContentType.PNG and _has_alpha(pixels)
            pixels = pixels.convert("RGBA" if keep_alpha else "RGB")
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        return Rejected(RejectionReason.TOO_MANY_PIXELS)
    except Exception:  # noqa: BLE001 -- any decoder failure means the file is not usable
        return Rejected(RejectionReason.CORRUPT)
    # Nothing from the source file's metadata reaches the copies.
    pixels.info = {}
    clean = _encode(pixels, content_type)
    if clean is None:
        return Rejected(RejectionReason.TOO_LARGE)
    return Processed(
        content_type=content_type,
        clean=clean,
        preview=_preview(pixels),
        width=pixels.width,
        height=pixels.height,
        sha256=hashlib.sha256(clean).hexdigest(),
        original_sha256=hashlib.sha256(data).hexdigest(),
    )


# Generated visuals (FR-046, FR-050, D33, D34) ------------------------------------------------

# The long side of a picture sent to an image model. A reference needs no more, and five
# full-size inputs would not fit one request or the worker's memory.
WORKING_SIDE = 2048
_FONTS = Path(__file__).resolve().parents[1] / "fonts"
LATIN_FONT = _FONTS / "Inter.ttf"
URDU_FONT = _FONTS / "NotoNastaliqUrdu.ttf"
_WHITE = (255, 255, 255)


class OverlayTooLong(Exception):
    """The text does not fit its box even at the smallest letter size."""


class ShapingUnavailable(Exception):
    """Right-to-left text cannot be shaped here, so it is not drawn at all."""


@dataclass(frozen=True)
class Visual:
    """A picture at a Feed size, with what was done to get it there."""

    image: Processed
    aspect: str
    action: str  # none, resize, crop or pad
    phash: str


def _open(data: bytes) -> Image.Image:
    """Decode bytes this worker already checked and re-encoded."""
    image = Image.open(io.BytesIO(data))
    image.load()
    return image


def _flat(image: Image.Image, background: tuple[int, int, int] = _WHITE) -> Image.Image:
    if image.mode == "RGB":
        return image
    rgba = image.convert("RGBA")
    flat = Image.new("RGB", rgba.size, background)
    flat.paste(rgba, mask=rgba.getchannel("A"))
    return flat


def working_copy(data: bytes, side: int = WORKING_SIDE) -> tuple[bytes, str]:
    """A JPEG of a checked image, at most ``side`` pixels on its long side."""
    image = _flat(_open(data))
    longest = max(image.size)
    if longest > side:
        scale = side / longest
        image = image.resize((max(1, round(image.width * scale)),
                              max(1, round(image.height * scale))), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=90, optimize=True)
    return buffer.getvalue(), ContentType.JPEG.value


# How ``main_colour`` decides. A pixel this far from the backdrop belongs to the product; the
# backdrop must be this even; and one colour must cover this share of the product.
_APART = 48
_EVEN = 0.8
_STANDS_OUT = 0.5


def _near(first: Sequence[int], second: Sequence[int]) -> bool:
    return sum((a - b) ** 2 for a, b in zip(first, second, strict=True)) <= _APART ** 2


def main_colour(data: bytes) -> str | None:
    """The one main colour of a product photo as ``#RRGGBB``, or None when the photo does not say
    clearly: a busy backdrop, a product with several colours, or one as light as its backdrop.
    A wrong colour in a prompt is worse than none, so every doubt ends in None."""
    small = _flat(_open(data))
    small.thumbnail((160, 160), Image.Resampling.BOX)
    width, height = small.size
    raw = small.tobytes()
    pixels = [tuple(raw[at:at + 3]) for at in range(0, len(raw), 3)]
    edge = [pixel for at, pixel in enumerate(pixels)
            if at // width in (0, height - 1) or at % width in (0, width - 1)]
    backdrop = [int(median(channel)) for channel in zip(*edge, strict=True)]
    if sum(_near(pixel, backdrop) for pixel in edge) < _EVEN * len(edge):
        return None
    product = [pixel for pixel in pixels if not _near(pixel, backdrop)]
    if len(product) < len(pixels) // 20:
        return None
    centre = [int(median(channel)) for channel in zip(*product, strict=True)]
    main = [pixel for pixel in product if _near(pixel, centre)]
    if len(main) < _STANDS_OUT * len(product):
        return None
    # Among those, the colour most of them have: seams, shine and embroidery blur a middle value.
    steps = Counter(tuple(value // 16 for value in pixel) for pixel in main)
    most = steps.most_common(1)[0][0]
    cloth = [pixel for pixel in main if tuple(value // 16 for value in pixel) == most]
    return "#{:02X}{:02X}{:02X}".format(*(int(median(channel))
                                         for channel in zip(*cloth, strict=True)))


def _hash_of(image: Image.Image) -> str:
    """A 64-bit difference hash: which of each pair of neighbours is brighter, on a 9 by 8
    grey thumbnail. Pictures that look alike differ in few bits."""
    small = _flat(image).convert("L").resize((9, 8), Image.Resampling.LANCZOS)
    pixels = small.tobytes()
    bits = 0
    for row in range(8):
        for column in range(8):
            bits = (bits << 1) | (pixels[row * 9 + column] > pixels[row * 9 + column + 1])
    return f"{bits:016x}"


def perceptual_hash(data: bytes) -> str:
    return _hash_of(_open(data))


def _finish(pixels: Image.Image, content_type: ContentType, source: bytes) -> Processed | None:
    pixels.info = {}
    clean = _encode(pixels, content_type)
    if clean is None:
        return None
    return Processed(content_type=content_type, clean=clean, preview=_preview(pixels),
                     width=pixels.width, height=pixels.height,
                     sha256=hashlib.sha256(clean).hexdigest(),
                     original_sha256=hashlib.sha256(source).hexdigest())


def fit_to_feed(image: Processed, accent: str | None = None) -> Visual | None:
    """The one repair pass for a picture: resize, centre-crop or pad it to a Feed size. None
    when it cannot be brought there (``repair.plan_fit``)."""
    plan = plan_fit(image.width, image.height)
    if plan is None:
        return None
    if plan.action == "none":
        return Visual(image, plan.aspect, "none", perceptual_hash(image.clean))
    pixels = _flat(_open(image.clean))
    if plan.action == "crop":
        assert plan.box is not None
        pixels = pixels.crop(plan.box)
    if plan.action == "pad":
        assert plan.inner is not None
        inner = pixels.resize(plan.inner, Image.Resampling.LANCZOS)
        pixels = Image.new("RGB", plan.size, parse_colour(accent) or _WHITE)
        pixels.paste(inner, ((plan.size[0] - inner.width) // 2,
                             (plan.size[1] - inner.height) // 2))
    else:
        pixels = pixels.resize(plan.size, Image.Resampling.LANCZOS)
    fitted = _finish(pixels, image.content_type, image.clean)
    if fitted is None:
        return None
    return Visual(fitted, plan.aspect, plan.action, _hash_of(pixels))


def shaping_available() -> bool:
    return bool(features.check("raqm"))


def _font(text: str, size: int) -> tuple[ImageFont.FreeTypeFont, dict[str, Any]]:
    if needs_shaping(text):
        if not shaping_available():
            raise ShapingUnavailable
        font = ImageFont.truetype(str(URDU_FONT), size, layout_engine=ImageFont.Layout.RAQM)
        return font, {"direction": "rtl", "language": "ur"}
    font = ImageFont.truetype(str(LATIN_FONT), size)
    try:
        font.set_variation_by_name("Bold")
    except (OSError, ValueError):  # a build without variable-font support draws Regular
        pass
    return font, {}


def _label(spot: Spot | None, room: tuple[int, int, int, int], width: int,
           height: int) -> tuple[int, int, int, int]:
    """A message's own box, no larger than its words, held to its place in the room it has."""
    left, top, right, bottom = room
    width = min(right - left, width)
    if spot is Spot.CENTRE:
        left, top = (left + right - width) // 2, (top + bottom - height) // 2
    elif spot is Spot.BOTTOM_LEFT:
        top = bottom - height
    return left, top, left + width, top + height


def _halves(text: str) -> list[str]:
    """The text in two lines, broken at the space nearest its middle."""
    spaces = [at for at, letter in enumerate(text) if letter == " "]
    if not spaces:
        return [text]
    middle = min(spaces, key=lambda at: abs(at - len(text) / 2))
    return [text[:middle], text[middle + 1:]]


def render(data: bytes, crop: tuple[int, int, int, int] | None,
           overlays: Sequence[Overlay], accent: str | None) -> Processed:
    """A picture drawn again from its source: cut to ``crop`` first (left, top, right,
    bottom; None keeps the whole picture), then each overlay in its fixed box with the brand
    colour as the fill, black or white letters, the letters shrunk until the text fits. A
    message takes two lines before it shrinks, and its box is as wide as its words. The order
    matters: an overlay is placed on the picture a viewer will see, never cut through.
    Raises ``OverlayTooLong`` or ``ShapingUnavailable``; never draws broken text."""
    pixels = _flat(_open(data)).copy()
    if crop is not None:
        pixels = pixels.crop(crop)
    if pixels.size not in SIZES.values():
        raise ValueError("only a Feed-size picture is drawn")
    draw = ImageDraw.Draw(pixels)
    fill, ink = colours(accent)
    for overlay in overlays:
        left, top, right, bottom = box(overlay.kind, pixels.width, pixels.height, overlay.spot)
        message = overlay.kind is OverlayKind.MESSAGE
        height, room = (bottom - top) // (2 if message else 1), (right - left) * 0.88
        size, lines = round(height * FONT_SHARE), [overlay.text]
        while True:
            font, options = _font(overlay.text, size)
            widest = max(draw.textlength(line, font=font, **options) for line in lines)
            if widest <= room:
                break
            if message and len(lines) == 1 and len(_halves(overlay.text)) == 2:
                lines = _halves(overlay.text)
                continue
            size -= 2
            if size < round(height * MIN_FONT_SHARE):
                raise OverlayTooLong
        if message:
            left, top, right, bottom = _label(overlay.spot, (left, top, right, bottom),
                                              round(widest + height * 0.8), height * len(lines))
        draw.rounded_rectangle((left, top, right, bottom), radius=height // 4, fill=fill)
        for index, line in enumerate(lines):
            middle = (top + bottom) / 2 + (index - (len(lines) - 1) / 2) * height * 0.8
            draw.text(((left + right) / 2, middle), line, font=font, fill=ink, anchor="mm",
                      **options)
    content_type = sniff(data[:16]) or ContentType.JPEG
    drawn = _finish(pixels, content_type, data)
    if drawn is None:
        raise ValueError("the drawn picture is too large to store")
    return drawn


def draw_overlays(data: bytes, overlays: Sequence[Overlay], accent: str | None) -> Processed:
    """Overlays on the whole picture."""
    return render(data, None, overlays, accent)


_COMPARE_SIDE = 64


def difference(first: bytes, second: bytes) -> float:
    """How far two pictures are apart: the mean difference per colour channel, 0 to 255, of
    small copies of both. Unlike the perceptual hash it sees an even change, such as a darker
    background, so it answers "did the edit change anything?" (``studio.MIN_CHANGE``)."""
    size = (_COMPARE_SIDE, _COMPARE_SIDE)
    small = [_flat(_open(data)).resize(size, Image.Resampling.BILINEAR)
             for data in (first, second)]
    means = ImageStat.Stat(ImageChops.difference(small[0], small[1])).mean
    return float(sum(means) / len(means))


class ImageChecker:
    """Runs image work off the event loop, a few at a time."""

    def __init__(self, concurrency: int = 2) -> None:
        self._slots = asyncio.Semaphore(concurrency)

    async def run(self, work: Callable[..., T], *args: Any) -> T:
        async with self._slots:
            return await asyncio.to_thread(work, *args)

    async def check(self, data: bytes) -> Processed | Rejected:
        return await self.run(process_upload, data)
