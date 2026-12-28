"""``docs/agent/PROMPTS.md`` shows every prompt as a model gets it, for one made-up campaign. This
keeps the document true: change a prompt and the test fails until the document is written again.

    ADAURA_WRITE_PROMPTS=1 uv run --frozen pytest tests/unit/test_prompt_document.py
"""

import os
import re
import textwrap
from dataclasses import replace
from datetime import date
from pathlib import Path
from uuid import UUID

import pytest

from adaura.adapters.ai import copy, image, planner, reviewer, scenes
from adaura.adapters.ai.image import ImagePurpose, ImageRequest, InputImage
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.generation import ItemKind
from adaura.domain.creative.models import POSE_TEXT, Pose
from adaura.domain.planning.occasions import Region
from adaura.domain.planning.plans import OccasionRef, PlanningInput, PlanRequest

DOCUMENT = Path(__file__).parents[3] / "docs" / "agent" / "PROMPTS.md"
BLOCK = re.compile(r"(<!-- prompt: ([a-z ]+) -->\n```text\n)(.*?)(\n```)", re.DOTALL)

BRAND: dict[str, object] = {
    "brand_name": "Noor Threads", "fashion_category": "Ready-to-wear",
    "product_description": "Embroidered chiffon suits for women",
    "target_audience": "Women aged 22 to 45", "primary_market": "Lahore, Pakistan",
    "copy_language": "english", "brand_voice": "Elegant and warm",
    "visual_treatment": "lifestyle", "accent_color": "#193725"}
NAME, DESCRIPTION = "Emerald suit", "Three-piece emerald chiffon suit with gold embroidery."
AUDIENCE, MESSAGE = "Women aged 22 to 45 in Lahore", "An emerald suit for Eid"
MODEL = InputImage("model", b"", "image/jpeg")
GARMENT = InputImage("garment", b"", "image/jpeg", "#193725")
PICTURE = {"product_name": NAME, "product_description": DESCRIPTION, "audience": AUDIENCE,
           "place": "Lahore, Pakistan", "occasion": "Eid-ul-Fitr",
           "brand_category": "Ready-to-wear", "brand_voice": "Elegant and warm",
           "brand_colour": "#193725"}
COPY = copy.CopyRequest(
    language="english", objective=Objective.SALES, product_name=NAME,
    product_description=DESCRIPTION, audience=AUDIENCE, key_message=MESSAGE,
    tones=("warm", "elegant"), hashtags=("#EidLooks",), occasion="Eid-ul-Fitr", brand=BRAND,
    references=(), variants=3)
PHOTO = reviewer.Reference(b"", "image/jpeg")
REVIEW = reviewer.ReviewRequest(
    kind=ItemKind.VISUAL, language="english", objective=Objective.SALES, product_name=NAME,
    product_description=DESCRIPTION, audience=AUDIENCE, key_message=MESSAGE, tone="warm",
    occasion="Eid-ul-Fitr", brand=BRAND, treatment="lifestyle", product_photo=PHOTO,
    fitting=PHOTO)


def picture(purpose: ImagePurpose, detail: str, data: dict[str, str],
            *images: InputImage) -> str:
    return image.build_prompt(ImageRequest(purpose, detail, data, images, 1))


def visual(treatment: str, *, on_model: bool = True) -> str:
    detail = image.visual_detail(treatment, on_model=on_model, occasion="Eid-ul-Fitr")
    return picture(ImagePurpose.VISUAL, detail, PICTURE, GARMENT)


def prompts() -> dict[str, str]:
    plan = planner.build_prompt(PlanningInput(
        today=date(2027, 2, 10), region=Region.PK, campaign_name="Eid", objective=Objective.SALES,
        product_name=NAME, product_description=DESCRIPTION, presentation_mode="on_model",
        brand=BRAND, occasion=OccasionRef(UUID(int=1), False, "1448", "Eid-ul-Fitr",
                                          date(2027, 3, 10)),
        occasion_lead_days=14,
        request=PlanRequest(budget_minor=5_000_000, budget_kind="lifetime", currency="PKR")))
    pose = POSE_TEXT[Pose.STANDING_FRONT]
    text = replace(REVIEW, kind=ItemKind.COPY, treatment=None, product_photo=None, fitting=None,
                   copy={"primary_text": "Celebrate Eid in emerald.", "headline": "Eid in emerald",
                         "description": "Emerald suit", "hashtags": ["#EidLooks"],
                         "cta": "SHOP_NOW"})
    return {
        "plan": f"{planner.SYSTEM}\n\n{plan}",
        "ad text": f"{copy.SYSTEM}\n\n{copy.build_prompt(COPY)}",
        "fashion model": picture(
            ImagePurpose.MODEL, image.model_detail(pose, False),
            {"direction": "Friendly catalogue look", "place": "Lahore, Pakistan",
             "audience": AUDIENCE}),
        "described fashion model": picture(
            ImagePurpose.MODEL, image.model_detail(pose, True),
            {"appearance": "About 30, curly hair", "direction": "Friendly catalogue look",
             "place": "Lahore, Pakistan"}),
        "fitting": picture(ImagePurpose.FITTING, "", {
            "product_name": NAME, "product_description": DESCRIPTION}, MODEL, GARMENT),
        "lifestyle picture": visual("lifestyle"),
        "studio picture": visual("studio"),
        "promotional picture without a model": visual("promotional", on_model=False),
        "edit": picture(ImagePurpose.EDIT, "",
                        {image.EDIT_REQUEST: "Make the wall a soft beige"}, MODEL),
        "scoring a picture": f"{reviewer.SYSTEM}\n\n{reviewer.build_prompt(REVIEW)}",
        "scoring a text": reviewer.build_prompt(text),
        "settings": "\n".join(
            [f"Studio pictures: {scenes.STUDIO}", f"The member's own scene: {scenes.OWN}",
             f"No occasion: {scenes.EVERYDAY}",
             f"An occasion the business added: {scenes.OTHER_OCCASION}",
             *(f"{name}: {scene}" for name, scene in scenes.OCCASIONS.items())]),
    }


def wrapped(text: str) -> str:
    return "\n".join(textwrap.fill(line, 100, break_long_words=False, break_on_hyphens=False)
                     for line in text.splitlines())


def test_the_document_shows_every_prompt_as_it_is_sent() -> None:
    want = {name: wrapped(text) for name, text in prompts().items()}
    document = DOCUMENT.read_text("utf-8")
    if os.getenv("ADAURA_WRITE_PROMPTS") == "1":
        document = BLOCK.sub(lambda found: found[1] + want[found[2]] + found[4], document)
        DOCUMENT.write_text(document, "utf-8")
    shown = {found[2]: found[3] for found in BLOCK.finditer(document)}
    assert set(shown) == set(want)
    for name, text in want.items():
        assert shown[name] == text, f"{name}: write docs/agent/PROMPTS.md again"


@pytest.mark.parametrize("version", [
    planner.PROMPT_VERSION, copy.PROMPT_VERSION, copy.REVISE_PROMPT_VERSION,
    reviewer.PROMPT_VERSION, *image.PROMPT_VERSIONS.values()])
def test_the_document_names_every_prompt_version(version: str) -> None:
    assert f"`{version}`" in DOCUMENT.read_text("utf-8")
