"""Real pictures from Cloudflare's free plan, made from the prototype's own pictures.

    ADAURA_RUN_LIVE_TESTS=1 uv run --frozen pytest adaura/adapters/ai/cloudflare/tests/test_live.py

About 750 of the 10,000 free neurons of a day. ``ADAURA_LIVE_PICTURES=<folder>`` keeps the
pictures, so that a person can look at them: the checks below only see the shape and that the
garment kept its colour."""

import io
import os
from collections.abc import Callable
from pathlib import Path

import pytest
from PIL import Image

from adaura.adapters.ai.cloudflare import CloudflareImageModel, connect
from adaura.adapters.ai.image import (
    EDIT_REQUEST,
    ImageModel,
    ImagePurpose,
    ImageRequest,
    ImageResult,
    InputImage,
    model_detail,
    visual_detail,
)
from adaura.adapters.image_processing import (
    Processed,
    main_colour,
    process_upload,
    working_copy,
)
from adaura.domain.creative.format_rules import aspect_of
from adaura.domain.creative.models import POSE_TEXT
from adaura.workers.backups import Lineup, ask

pytestmark = [pytest.mark.live, pytest.mark.anyio]

ASSETS = Path(__file__).parents[6] / "Adaura-Design-Prototype" / "assets"
KLEIN, SCHNELL = "flux-2-klein-4b", "flux-1-schnell"
WHO = ImageRequest(
    ImagePurpose.MODEL, model_detail(next(iter(POSE_TEXT.values())), described=True),
    {"direction": "Warm and confident, for a clothing brand in Pakistan.",
     "appearance": "Woman, about 28, long dark hair"}, (), 2_147_483_647)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def cloudflare() -> Callable[[str], CloudflareImageModel]:
    if os.getenv("ADAURA_RUN_LIVE_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_LIVE_TESTS=1 to call Cloudflare.")
    return connect


def asset(name: str) -> InputImage:
    data, content_type = working_copy((ASSETS / name).read_bytes())
    return InputImage(name, data, content_type, main_colour(data))


def checked(result: ImageResult, name: str) -> Processed:
    """The picture as the workers would accept it."""
    image, = result.images
    picture = process_upload(image.data)
    assert isinstance(picture, Processed)
    if folder := os.getenv("ADAURA_LIVE_PICTURES"):
        (Path(folder) / f"{name}.jpg").write_bytes(image.data)
    return picture


def green(picture: Processed) -> bool:
    """Whether the garment in the middle is still the emerald one: a third of the points there
    are a clear green. Pictures without it have none."""
    image = Image.open(io.BytesIO(picture.clean)).convert("HSV")
    width, height = image.size
    middle = image.crop((width * 2 // 5, height * 3 // 10, width * 3 // 5, height * 6 // 10))
    points = middle.resize((40, 60)).tobytes()
    # Hue runs from 0 to 255: 85 is green and 128 is cyan.
    clear = [70 <= points[i] <= 128 and points[i + 1] > 60 for i in range(0, len(points), 3)]
    return sum(clear) > len(clear) / 3


@pytest.mark.parametrize("model", [KLEIN, SCHNELL])
async def test_a_fashion_model_is_made_from_words(
        cloudflare: Callable[[str], CloudflareImageModel], model: str) -> None:
    chosen = cloudflare(model)
    await chosen.check()
    picture = checked(await chosen.generate(WHO), f"model-{model}")
    assert aspect_of(picture.width, picture.height) == ("4:5" if model == KLEIN else "1:1")


@pytest.mark.parametrize(("name", "request_"), [
    ("fitting", ("model-neutral-studio.png", "emerald-product-flatlay.png")),
    ("visual", ("emerald-studio.png", *["emerald-product-flatlay.png"] * 5)),
    ("edit", ("emerald-studio.png",)),
])
async def test_the_garment_keeps_its_colour(
        cloudflare: Callable[[str], CloudflareImageModel], name: str,
        request_: tuple[str, ...]) -> None:
    product = {"product_name": "Emerald embroidered kurta set"}
    detail, data, ratio = {
        "fitting": ("", product, "4:5"),
        "visual": (visual_detail("studio", on_model=True), product, "4:5"),
        "edit": ("", {EDIT_REQUEST: "Make the background a soft beige wall."}, "1:1"),
    }[name]
    asked = ImageRequest(ImagePurpose(name), detail, data, tuple(map(asset, request_)), 21,
                         aspect_ratio=ratio)
    picture = checked(await cloudflare(KLEIN).generate(asked), name)
    assert aspect_of(picture.width, picture.height) == ratio and green(picture)


async def test_the_backup_makes_the_fashion_model_when_klein_is_gone(
        cloudflare: Callable[[str], CloudflareImageModel]) -> None:
    """Cloudflare itself says that the first model does not exist."""
    missing = cloudflare(KLEIN)
    missing.model = "flux-0-missing"
    models: Lineup[ImageModel] = Lineup(missing, cloudflare(SCHNELL))

    async def allowed() -> bool:
        return True

    result = await ask(models, lambda model: model.generate(WHO), allowed)
    assert result.model == SCHNELL and checked(result, "backup")
    assert [model.model for model in models.there()] == [SCHNELL]
