"""One picture from one request to Workers AI's REST API. No retry and no second model: the
workers do both (``workers/backups.py``), because they count and cap every call.

Seen in real calls on 27 and 28 December 2026, and not all of it is in Cloudflare's pages:

* Klein takes a multipart form, at most four input pictures, any size in steps of 16 and a seed.
  With input pictures of 1024 pixels it kept faces and embroidery better than with 512.
* Schnell takes JSON with ``prompt`` and ``steps`` and refuses every other field, so it gets no
  seed and no shape: its pictures are always 1024 x 1024. It sometimes does not answer at all.
* A picture comes back as base64 text in ``result.image``, a JPEG.
* HTTP 429 means two things, told apart by the error's own number: busy, or the account's free
  daily amount is used up. An unknown model is a 400 on a run and a 404 on a lookup.
* An error's message can repeat the request, so only its number is logged.
"""

import asyncio
import base64
import binascii
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from math import sqrt
from typing import Any

import httpx

from adaura.adapters.ai import provider_errors
from adaura.adapters.ai.image import (
    PROMPT_VERSIONS,
    GeneratedImage,
    ImageModelError,
    ImageRequest,
    ImageResult,
    build_prompt,
    classify,
    failed,
)
from adaura.adapters.image_processing import working_copy
from adaura.domain.ai_models import CLOUDFLARE

log = logging.getLogger(__name__)

API = "https://api.cloudflare.com/client/v4/accounts"
FAMILY = "@cf/black-forest-labs"

MAX_PICTURES = 4
INPUT_SIDE = 1024
# As many pixels as 896 x 1120, our 4:5 picture.
_PIXELS = 896 * 1120
_STEP = 16

# https://developers.cloudflare.com/workers-ai/platform/errors/ (read on 28 December 2026). 7000
# is not listed there: it is what a run with an unknown model gets. Neither is 4006.
_BY_NUMBER = {
    3036: provider_errors.QUOTA_EXHAUSTED,
    # What the used-up daily amount really answered on 28 December 2026.
    4006: provider_errors.QUOTA_EXHAUSTED,
    3040: provider_errors.RATE_LIMITED,
    **dict.fromkeys((3042, 5007, 5028, 7000), provider_errors.GONE),
}


def size_of(aspect_ratio: str) -> tuple[int, int]:
    """Width and height for a ratio such as ``4:5``, in the steps the model takes."""
    across, down = (int(part) for part in aspect_ratio.split(":"))
    width = sqrt(_PIXELS * across / down)
    return round(width / _STEP) * _STEP, round(width * down / across / _STEP) * _STEP


async def _klein(request: ImageRequest) -> dict[str, Any]:
    width, height = size_of(request.aspect_ratio)
    fields = {"prompt": build_prompt(request), "width": width, "height": height,
              "seed": request.seed}
    form: list[tuple[str, tuple[str | None, Any] | tuple[str, bytes, str]]] = [
        (name, (None, str(value))) for name, value in fields.items()]
    # The main picture comes first, so the ones left out are the last references.
    for index, picture in enumerate(request.images[:MAX_PICTURES]):
        data, content_type = await asyncio.to_thread(working_copy, picture.data, INPUT_SIDE)
        form.append((f"input_image_{index}", (f"{index}.jpg", data, content_type)))
    return {"files": form}


async def _schnell(request: ImageRequest) -> dict[str, Any]:
    return {"json": {"prompt": build_prompt(request), "steps": 4}}


@dataclass(frozen=True)
class _Shape:
    """How one model wants to be asked, and how long it may take (seconds)."""

    body: Callable[[ImageRequest], Any]
    timeout: float


_SHAPES: Mapping[str, _Shape] = {
    "flux-2-klein-4b": _Shape(_klein, 60.0),
    # It answers in three seconds or not at all, so waiting longer only delays the member.
    "flux-1-schnell": _Shape(_schnell, 30.0),
}


class CloudflareImageModel:
    provider = CLOUDFLARE

    def __init__(self, account_id: str, token: str, model: str,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.model = model
        self._shape = _SHAPES[model]
        self._base = f"{API}/{account_id}/ai/"
        self._headers = {"Authorization": f"Bearer {token}", "User-Agent": "adaura/1.0"}
        self._transport = transport

    async def _send(self, method: str, path: str, **body: Any) -> httpx.Response:
        try:
            async with httpx.AsyncClient(base_url=self._base, headers=self._headers,
                                         timeout=self._shape.timeout,
                                         transport=self._transport) as client:
                response = await client.request(method, path, **body)
        except httpx.HTTPError as error:
            raise classify(None) from error
        if not response.is_success:
            raise self._refusal(response)
        return response

    def _refusal(self, response: httpx.Response) -> ImageModelError:
        try:
            number = int(response.json()["errors"][0]["code"])
        except (ValueError, KeyError, IndexError, TypeError):
            number = 0
        log.warning("cloudflare_call_failed model=%s status=%s code=%s", self.model,
                    response.status_code, number)
        name = _BY_NUMBER.get(number)
        return failed(name) if name else classify(response.status_code)

    async def generate(self, request: ImageRequest) -> ImageResult:
        response = await self._send("POST", f"run/{FAMILY}/{self.model}",
                                    **await self._shape.body(request))
        return ImageResult(_pictures(response), self.model, PROMPT_VERSIONS[request.purpose])

    async def check(self) -> None:
        """A lookup, which costs nothing."""
        await self._send("GET", "models/schema", params={"model": f"{FAMILY}/{self.model}"})


def _pictures(response: httpx.Response) -> tuple[GeneratedImage, ...]:
    """The picture of an answer. None at all when it holds no readable one, which the workers
    treat as a refusal."""
    try:
        data = base64.b64decode(response.json()["result"]["image"], validate=True)
    except (ValueError, KeyError, TypeError, binascii.Error):
        return ()
    return (GeneratedImage(data, "image/jpeg"),) if data else ()
