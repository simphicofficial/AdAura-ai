"""The Cloudflare connection against made-up answers in the shapes that real calls gave."""

import base64
import io
import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest
from PIL import Image

from adaura.adapters.ai.cloudflare import CloudflareImageModel, connect
from adaura.adapters.ai.cloudflare.pictures import size_of
from adaura.adapters.ai.image import (
    PROMPT_VERSIONS,
    ImageModelError,
    ImagePurpose,
    ImageRequest,
    InputImage,
    build_prompt,
    make_image_model,
)
from adaura.adapters.image_processing import working_copy
from adaura.domain.ai_models import CLOUDFLARE, PICTURE_JOBS, AiJob, problem, read_choice
from adaura.domain.campaigns.jobs import FailureClass
from adaura.domain.creative.format_rules import SIZES, aspect_of
from adaura.domain.creative.models import MAX_APPEARANCE, MAX_DIRECTION, POSE_TEXT

pytestmark = pytest.mark.anyio

ACCOUNT, TOKEN = "0" * 32, "made-up-token"
KLEIN, SCHNELL = "flux-2-klein-4b", "flux-1-schnell"
JPEG = b"\xff\xd8 a picture"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def photo(width: int = 1600, height: int = 2000, colour: str = "red") -> InputImage:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), colour).save(buffer, "PNG")
    return InputImage(colour, buffer.getvalue(), "image/png")


def request(purpose: ImagePurpose = ImagePurpose.FITTING, *images: InputImage,
            **changes: Any) -> ImageRequest:
    return ImageRequest(purpose, "", {"product": "Kurta"}, images, 7, **changes)


def answer(status: int = 200, **body: Any) -> httpx.Response:
    return httpx.Response(status, json=body)


def refusal(status: int, number: int) -> httpx.Response:
    return answer(status, success=False, errors=[{"code": number, "message": "words"}])


PICTURE = answer(result={"image": base64.b64encode(JPEG).decode()}, success=True)


def cloudflare(model: str, reply: httpx.Response | Exception) -> tuple[
        CloudflareImageModel, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def handle(sent: httpx.Request) -> httpx.Response:
        seen.append(sent)
        if isinstance(reply, Exception):
            raise reply
        return httpx.Response(reply.status_code, content=reply.content)

    return CloudflareImageModel(ACCOUNT, TOKEN, model, httpx.MockTransport(handle)), seen


def form(sent: httpx.Request) -> dict[str, bytes]:
    """The parts of a multipart request by name."""
    boundary = sent.headers["content-type"].split("boundary=")[1].encode()
    parts = {}
    for part in sent.content.split(b"--" + boundary)[1:-1]:
        head, _, value = part.partition(b"\r\n\r\n")
        parts[head.split(b'name="')[1].split(b'"')[0].decode()] = value.removesuffix(b"\r\n")
    return parts


# What is sent ------------------------------------------------------------------------------


async def test_klein_gets_a_form_with_the_prompt_the_shape_the_seed_and_the_pictures() -> None:
    model, seen = cloudflare(KLEIN, PICTURE)
    asked = request(ImagePurpose.FITTING, photo(colour="red"), photo(colour="blue"))
    result = await model.generate(asked)
    assert [(p.data, p.content_type) for p in result.images] == [(JPEG, "image/jpeg")]
    assert (result.model, result.prompt_version) == (
        KLEIN, PROMPT_VERSIONS[ImagePurpose.FITTING])
    sent, = seen
    assert str(sent.url) == ("https://api.cloudflare.com/client/v4/accounts/" + ACCOUNT
                             + "/ai/run/@cf/black-forest-labs/" + KLEIN)
    assert sent.headers["authorization"] == f"Bearer {TOKEN}"
    parts = form(sent)
    assert parts["prompt"].decode() == build_prompt(asked)
    assert [parts[name] for name in ("width", "height", "seed")] == [b"896", b"1120", b"7"]
    first, second = (Image.open(io.BytesIO(parts[f"input_image_{i}"])) for i in (0, 1))
    assert first.size == second.size == (819, 1024)
    red, blue = first.convert("RGB").getpixel((9, 9)), second.convert("RGB").getpixel((9, 9))
    assert isinstance(red, tuple) and isinstance(blue, tuple)
    assert red[0] > 200 and blue[2] > 200


async def test_klein_gets_the_first_four_pictures_of_an_ad_with_many() -> None:
    """The fitting and up to five product photos; the main one is first."""
    model, seen = cloudflare(KLEIN, PICTURE)
    colours = ("red", "blue", "lime", "white", "black", "yellow")
    pictures = [photo(80, 100, colour) for colour in colours]
    await model.generate(request(ImagePurpose.VISUAL, *pictures))
    parts = form(seen[0])
    assert [parts[f"input_image_{i}"] for i in range(4)] == [
        working_copy(picture.data)[0] for picture in pictures[:4]]
    assert "input_image_4" not in parts


async def test_schnell_gets_nothing_but_the_prompt_and_the_steps() -> None:
    model, seen = cloudflare(SCHNELL, PICTURE)
    asked = request(ImagePurpose.MODEL)
    assert (await model.generate(asked)).model == SCHNELL
    assert json.loads(seen[0].content) == {"prompt": build_prompt(asked), "steps": 4}


def test_the_longest_description_of_a_fashion_model_fits_schnell() -> None:
    """It refuses more than 2,048 characters."""
    longest = max(len(build_prompt(ImageRequest(
        ImagePurpose.MODEL, pose, {"direction": "x" * MAX_DIRECTION,
                                   "appearance": "y" * MAX_APPEARANCE}, (), 1)))
        for pose in POSE_TEXT.values())
    assert longest <= 2_048


def test_every_shape_an_ad_may_have_is_asked_for() -> None:
    assert size_of("4:5") == (896, 1120)
    for name in SIZES:
        width, height = size_of(name)
        assert aspect_of(width, height) == name and width % 16 == height % 16 == 0


# What comes back ---------------------------------------------------------------------------


@pytest.mark.parametrize("body", [
    {"result": {}}, {"result": None}, {"result": {"image": ""}}, {"result": {"image": "%%"}},
    {"result": {"image": 5}}])
async def test_an_answer_without_a_picture_gives_none(body: dict[str, Any]) -> None:
    model, _ = cloudflare(KLEIN, answer(**body))
    assert (await model.generate(request())).images == ()


async def test_a_page_instead_of_an_answer_gives_none() -> None:
    model, _ = cloudflare(KLEIN, httpx.Response(200, text="<html>"))
    assert (await model.generate(request())).images == ()


@pytest.mark.parametrize(("reply", "failure", "code"), [
    (refusal(429, 3036), FailureClass.RATE_LIMITED, "model_quota_exhausted"),
    (refusal(429, 4006), FailureClass.RATE_LIMITED, "model_quota_exhausted"),
    (refusal(429, 3040), FailureClass.RATE_LIMITED, "model_rate_limited"),
    (refusal(429, 1), FailureClass.RATE_LIMITED, "model_rate_limited"),
    (refusal(408, 3007), FailureClass.TRANSIENT, "model_unavailable"),
    (httpx.Response(502, text="<html>"), FailureClass.TRANSIENT, "model_unavailable"),
    (httpx.ReadTimeout("slow"), FailureClass.TRANSIENT, "model_unavailable"),
    (httpx.ConnectError("down"), FailureClass.TRANSIENT, "model_unavailable"),
    (refusal(400, 7000), FailureClass.INVALID_INPUT, "model_gone"),
    (refusal(400, 5007), FailureClass.INVALID_INPUT, "model_gone"),
    (refusal(410, 5028), FailureClass.INVALID_INPUT, "model_gone"),
    (refusal(404, 6002), FailureClass.INVALID_INPUT, "model_gone"),
    (refusal(400, 3030), FailureClass.INVALID_INPUT, "model_refused"),
    (refusal(400, 9106), FailureClass.INVALID_INPUT, "model_refused"),
    (answer(400, errors=[]), FailureClass.INVALID_INPUT, "model_refused"),
])
async def test_each_failure_gets_its_reason(reply: httpx.Response | Exception,
                                            failure: FailureClass, code: str) -> None:
    model, seen = cloudflare(KLEIN, reply)
    for call in (model.generate(request()), model.check()):
        with pytest.raises(ImageModelError) as raised:
            await call
        assert (raised.value.failure, raised.value.code) == (failure, code)
    assert len(seen) == 2  # one request each: retrying is the workers' work


async def test_a_failure_is_logged_without_its_words_or_the_token(
        caplog: pytest.LogCaptureFixture) -> None:
    model, _ = cloudflare(KLEIN, refusal(400, 3030))
    with pytest.raises(ImageModelError):
        await model.generate(request())
    assert "status=400 code=3030" in caplog.text
    assert "words" not in caplog.text and TOKEN not in caplog.text


async def test_the_start_check_is_a_lookup() -> None:
    model, seen = cloudflare(KLEIN, answer(result={}, success=True))
    await model.check()
    assert seen[0].method == "GET" and seen[0].url.path.endswith("/ai/models/schema")
    assert seen[0].url.params["model"] == "@cf/black-forest-labs/" + KLEIN


# Choosing it -------------------------------------------------------------------------------


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> Callable[..., None]:
    def put(account: str, token: str) -> None:
        # An empty value hides a developer's own .env and counts as missing.
        monkeypatch.setitem(connect.__globals__["CloudflareSettings"].model_config,
                            "env_file", None)
        monkeypatch.setenv("ADAURA_CLOUDFLARE_ACCOUNT_ID", account)
        monkeypatch.setenv("ADAURA_CLOUDFLARE_API_TOKEN", token)

    return put


def test_the_models_do_the_work_they_were_chosen_for(env: Callable[..., None]) -> None:
    env(ACCOUNT, TOKEN)
    for name in (KLEIN, SCHNELL):
        model = make_image_model(read_choice(f"{CLOUDFLARE}:{name}"), "")
        assert isinstance(model, CloudflareImageModel) and model.model == name
    klein, schnell = (read_choice(f"{CLOUDFLARE}:{name}") for name in (KLEIN, SCHNELL))
    assert [problem(job, klein) for job in PICTURE_JOBS] == [None] * 4
    assert [job for job in PICTURE_JOBS if problem(job, schnell) is None] == [
        AiJob.FASHION_MODEL]


@pytest.mark.parametrize(("account", "token", "named"), [
    ("", TOKEN, "ADAURA_CLOUDFLARE_ACCOUNT_ID."),
    (ACCOUNT, "", "ADAURA_CLOUDFLARE_API_TOKEN."),
    ("", "", "ADAURA_CLOUDFLARE_ACCOUNT_ID and ADAURA_CLOUDFLARE_API_TOKEN."),
    ("a-token/../pasted", TOKEN, "ADAURA_CLOUDFLARE_ACCOUNT_ID."),
])
def test_a_missing_or_wrong_setting_is_named_and_never_shown(
        env: Callable[..., None], account: str, token: str, named: str) -> None:
    env(account, token)
    with pytest.raises(ValueError, match="Cloudflare models need") as raised:
        connect(KLEIN)
    text = str(raised.value)
    assert text.endswith(f"valid {named}") and "pasted" not in text and TOKEN not in text
