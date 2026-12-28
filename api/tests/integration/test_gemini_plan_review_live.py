"""The planner and the reviewer against the real Gemini API (FR-025 to FR-028, FR-069 to
FR-075). Switched on like ``test_gemini_copy_live.py``; every input is made up.

The two pictures are simple drawings, so this shows that a picture is looked at, not how well
a real garment photo is judged.
"""

import io
from dataclasses import replace
from datetime import date, timedelta
from typing import Any
from uuid import uuid4

import pytest
from langgraph.checkpoint.memory import InMemorySaver
from PIL import Image, ImageDraw

from adaura.adapters.ai.gemini_text import GeminiText
from adaura.adapters.ai.planner import ModelPlanner
from adaura.adapters.ai.reviewer import ModelReviewer, ReviewRequest
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.generation import ItemKind
from adaura.domain.creative.review import Answer, Criterion, read_answer
from adaura.domain.planning.occasions import Region
from adaura.domain.planning.plans import OccasionRef, PlanningInput
from adaura.workers.backups import Lineup
from adaura.workers.planning import PlanningRuntime
from tests.integration.gemini_live import TEXT_MODELS, live_text, patiently

pytestmark = [pytest.mark.integration, pytest.mark.live, pytest.mark.anyio]
TODAY = date(2026, 12, 5)
BRAND = {"brand_name": "Noor Threads", "brand_voice": "Elegant and warm"}
PRODUCT = "Red cotton kurta with white embroidery on the neckline."
REVIEW = ReviewRequest(
    kind=ItemKind.COPY, language="english", objective=Objective.SALES, product_name="Red kurta",
    product_description=PRODUCT, audience="Women aged 22 to 45 in Lahore",
    key_message="A kurta for Eid", tone="warm", occasion="Eid", brand=BRAND,
    copy={"primary_text": "Celebrate Eid in our red cotton kurta, finished by hand.",
          "headline": "Your Eid kurta", "description": "Red kurta by Noor Threads",
          "hashtags": ["#Eid"], "cta": "SHOP_NOW"})


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(params=TEXT_MODELS)
def text(request: pytest.FixtureRequest) -> GeminiText:
    return live_text(request.param)


async def test_the_model_drafts_a_plan_that_passes_our_rules(text: GeminiText) -> None:
    inputs = PlanningInput(
        today=TODAY, region=Region.PK, campaign_name="Eid", objective=Objective.SALES,
        product_name="Red kurta", product_description=PRODUCT, presentation_mode="on_model",
        brand=BRAND, occasion=OccasionRef(uuid4(), False, "1448", "Eid-ul-Fitr",
                                          TODAY + timedelta(days=20)), occasion_lead_days=14)
    # Memory only: no database is touched by drafting.
    worker = PlanningRuntime(None, Lineup(ModelPlanner(text)), None,  # type: ignore[arg-type]
                             InMemorySaver())
    # ``_draft`` applies the plan rules and allows the one corrected call.
    brief, model, prompt_version = await patiently(lambda: worker._draft(inputs))
    print(f"\nplan: {brief.budget}, {len(brief.phases)} phases")
    assert (model, prompt_version) == (text.model, "planner.v1")
    assert brief.objective is Objective.SALES and brief.occasion == inputs.occasion


def drawing(garment: str, embroidery: str) -> bytes:
    image = Image.new("RGB", (640, 800), "white")
    draw = ImageDraw.Draw(image)
    draw.polygon([(230, 150), (410, 150), (560, 330), (490, 380), (440, 320), (460, 700),
                  (180, 700), (200, 320), (150, 380), (80, 330)], fill=garment)
    for step in range(12):
        draw.ellipse((272 + step * 8, 170, 278 + step * 8, 176), fill=embroidery)
        draw.ellipse((317, 180 + step * 10, 323, 186 + step * 10), fill=embroidery)
    data = io.BytesIO()
    image.save(data, format="PNG")
    return data.getvalue()


async def reviewed(text: GeminiText, request: ReviewRequest) -> Answer:
    reviewer = ModelReviewer(text)
    result: Any = await patiently(lambda: reviewer.review(request))
    assert result.input_tokens > 0 and result.output_tokens > 0
    return read_answer(result.answer, request.kind)


async def test_the_model_reviews_a_text_in_our_format(text: GeminiText) -> None:
    answer = await reviewed(text, REVIEW)
    print(f"\ntext: { {c.value: j.score for c, j in answer.criteria.items()} }")


async def test_the_wrong_garment_scores_lower_than_the_right_one(text: GeminiText) -> None:
    scores = {}
    for name, picture in (("right", drawing("#b3121d", "white")),
                          ("wrong", drawing("#1c3f94", "#1c3f94"))):
        answer = await reviewed(text, replace(REVIEW, kind=ItemKind.VISUAL, copy=None,
                                              image=picture, image_type="image/png"))
        scores[name] = answer.criteria[Criterion.GARMENT_FIDELITY].score
    print(f"\ngarment match: {scores}")
    assert scores["wrong"] < scores["right"]
