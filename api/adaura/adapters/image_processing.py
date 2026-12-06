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
from dataclasses import dataclass

from PIL import Image, ImageCms, ImageOps

from adaura.domain.creative.assets import (
    MAX_BYTES,
    MAX_PIXELS,
    ContentType,
    RejectionReason,
    check_dimensions,
    preview_size,
    sniff,
)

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


class ImageChecker:
    """Runs the checks off the event loop, a few at a time."""

    def __init__(self, concurrency: int = 2) -> None:
        self._slots = asyncio.Semaphore(concurrency)

    async def check(self, data: bytes) -> Processed | Rejected:
        async with self._slots:
            return await asyncio.to_thread(process_upload, data)
