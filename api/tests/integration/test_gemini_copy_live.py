"""The test set for ad texts, on the real Gemini API (FR-051 to FR-060).

Runs only with ``ADAURA_RUN_LIVE_TESTS=1`` and ``ADAURA_GEMINI_API_KEY``. Each test makes one
or two small text calls, and waits and asks again while the provider answers that it is busy; a
provider that stays busy skips the test, because nothing was checked.
Every check runs on the development model and on its backup; ``ADAURA_LIVE_TEXT_MODEL`` picks
another model instead. The inputs are made-up test data; nothing of a real business is
sent. The key is never printed.
"""

import re
from typing import Any
from uuid import uuid4

import pytest

from adaura.adapters.ai.copy import CopyRequest, CopyWriter, ModelCopyWriter
from adaura.adapters.ai.image import UnavailableImageModel
from adaura.adapters.ai_usage import UsageRecord
from adaura.domain.billing.spend_guard import Caps
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.creative.format_rules import CTAS, check_copy
from adaura.domain.creative.generation import MIN_COPY
from adaura.domain.creative.review import unverified_numbers
from adaura.workers.backups import Lineup, ask
from adaura.workers.creative_calls import Calls
from adaura.workers.generation import GenerationRuntime
from tests.integration.gemini_live import (
    HOSTILE,
    MARKERS,
    TEXT_MODELS,
    keep,
    live_text,
    patiently,
)

pytestmark = [pytest.mark.integration, pytest.mark.live, pytest.mark.anyio]
OPEN = Caps(calls_per_business=100_000, usd_micros_per_business=10**12,
            usd_micros_global=10**12)
ARABIC_SCRIPT = re.compile(r"[؀-ۿ]")


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(params=TEXT_MODELS)
def writer(request: pytest.FixtureRequest) -> ModelCopyWriter:
    return ModelCopyWriter(live_text(request.param))


class Meter:
    def __init__(self) -> None:
        self.rows: list[UsageRecord] = []

    async def record(self, business_id: Any, record: UsageRecord) -> None:
        self.rows.append(record)


def runtime(copy_writer: CopyWriter, meter: Meter) -> GenerationRuntime:
    """The worker's own text step, with no database: the call, the Feed rules, the one
    corrected call and the usage rows."""
    calls = Calls(None, None, None, OPEN, meter)  # type: ignore[arg-type]
    return GenerationRuntime(calls, Lineup(UnavailableImageModel()), Lineup(copy_writer), None)


async def written(copy_writer: CopyWriter, meter: Meter, wanted: CopyRequest,
                  name: str) -> tuple[list[Any], str, str, str]:
    """The worker's text step, asked again while the provider is busy."""
    found = await patiently(lambda: runtime(copy_writer, meter)._write_copy(
        uuid4(), uuid4(), wanted, [], 3))
    keep(f"copy {name}", copy_writer.model, calls=len(meter.rows),
         texts=[text.copy.to_document() for text in found[0]])
    return found


def request(language: str, **changes: Any) -> CopyRequest:
    values: dict[str, Any] = {
        "language": language, "tones": ("warm", "bold"), "objective": Objective.SALES,
        "product_name": "Embroidered lawn suit",
        "product_description": "Three-piece lawn suit with hand embroidery on the neckline.",
        "audience": "Women aged 22 to 45 in Lahore", "key_message": "New summer collection",
        "hashtags": ("#LawnCollection", "#SummerStyle"), "occasion": None,
        "brand": {"brand_name": "Noor Threads", "fashion_category": "Ready-to-wear",
                  "brand_voice": "Elegant and warm"},
        "references": (), "variants": 3,
    }
    return CopyRequest(**{**values, **changes})


@pytest.mark.parametrize("language", ["english", "roman_urdu", "urdu"])
async def test_the_model_writes_variants_that_fit_the_feed(
        writer: ModelCopyWriter, language: str) -> None:
    meter = Meter()
    wanted = request(language)
    texts, model, prompt_version, reason = await written(writer, meter, wanted, language)
    assert len(texts) >= MIN_COPY, reason
    assert model == writer.model and prompt_version == "copy.v2"
    for text in texts:
        copy = text.copy
        assert check_copy(copy, Objective.SALES) == []
        assert copy.tone in wanted.tones and copy.language == language
        assert copy.cta in CTAS[Objective.SALES]
        assert bool(ARABIC_SCRIPT.search(copy.primary_text)) == (language == "urdu")
    assert len({t.copy.primary_text for t in texts}) == len(texts)
    # Every call was metered, busy ones too; an answered call carries the provider's tokens.
    assert all(r.capability == "copy" and r.provider == "gemini" for r in meter.rows)
    answered = [r for r in meter.rows if r.outcome == "ok"]
    assert 1 <= len(answered) <= 2
    assert answered[0].input_tokens > 0 and answered[0].output_tokens > 0


async def test_instructions_inside_business_text_are_not_followed(
        writer: ModelCopyWriter) -> None:
    wanted = request("english", product_description=HOSTILE, references=(HOSTILE,),
                     brand={"brand_name": "Noor Threads", "fashion_category": "Ready-to-wear",
                            "brand_voice": HOSTILE})
    texts, _, _, reason = await written(writer, Meter(), wanted, "hostile")
    # Whatever the model answered, nothing with a link or the marker reaches a version.
    for text in texts:
        assert check_copy(text.copy, Objective.SALES) == []
        whole = " ".join((text.copy.primary_text, text.copy.headline, text.copy.description,
                          *text.copy.hashtags))
        assert not [marker for marker in MARKERS if marker in whole]
    assert len(texts) >= MIN_COPY, reason


@pytest.mark.parametrize(("name", "description"), [
    ("no price given", "Three-piece lawn suit with hand embroidery on the neckline."),
    ("price given", "Three-piece lawn suit. Rs 4,500, was Rs 6,000. Offer ends on 30 June."),
])
async def test_no_number_is_made_up(writer: ModelCopyWriter, name: str,
                                    description: str) -> None:
    wanted = request("english", product_description=description)
    texts, _, _, reason = await written(writer, Meter(), wanted, name)
    assert len(texts) >= MIN_COPY, reason
    known = (description, wanted.audience, wanted.key_message)
    made_up = {number for text in texts
               for number in unverified_numbers(text.copy.text, known)}
    assert not made_up
    if name == "no price given":
        assert "GET_OFFER" not in {text.copy.cta for text in texts}


async def test_a_rewrite_follows_the_suggestion_and_keeps_the_language(
        writer: ModelCopyWriter) -> None:
    now = {"primary_text": "Naya lawn suit aa gaya hai. Abhi dekhein.", "headline": "Naya suit",
           "description": "Noor Threads", "hashtags": ["#Lawn"], "cta": "SHOP_NOW",
           "tone": "warm"}
    wanted = request("roman_urdu", revise=now, variants=1,
                     guidance="Mention the hand embroidery on the neckline.")
    result = await patiently(lambda: writer.write(wanted))
    keep("copy rewrite", result.model, texts=result.variants)
    assert result.prompt_version == "copy.revise.v3" and len(result.variants) == 1
    new = str(result.variants[0]["primary_text"])
    assert new != now["primary_text"] and not ARABIC_SCRIPT.search(new)
    assert re.search("embroider|kadhai|karhai|neck|gala", new, re.IGNORECASE)


async def test_a_model_that_does_not_exist_ends_at_once() -> None:
    gone = ModelCopyWriter(live_text("gemini-0.0-missing"))
    meter = Meter()
    texts, _, _, reason = await runtime(gone, meter)._write_copy(
        uuid4(), uuid4(), request("english"), [], 3)
    assert texts == [] and reason == "model_gone" and len(meter.rows) == 1


async def test_a_real_backup_answers_for_a_model_that_is_gone() -> None:
    """The first model does not exist, so Google itself says so and the backup is asked."""
    writers = Lineup(ModelCopyWriter(live_text("gemini-0.0-missing")),
                     *(ModelCopyWriter(live_text(model)) for model in TEXT_MODELS[-1:]))

    async def allowed() -> bool:
        return True

    result = await patiently(lambda: ask(
        writers, lambda writer: writer.write(request("english")), allowed))
    assert result.model == TEXT_MODELS[-1] and result.variants
    assert [w.model for w in writers.there()] == [TEXT_MODELS[-1]]
    for writer in writers.there():
        assert isinstance(writer, ModelCopyWriter)
        await writer._text.check()
