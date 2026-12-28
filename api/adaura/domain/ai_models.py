"""The AI models AdAura may use, and which of them fits which kind of work (D58). Pure: no I/O.

This list is the one place that knows a model: who runs it, what it costs, what it can do and
whether its provider may serve customers. A setting per kind of work names a model from it
(``settings.py``), the workers build the connection (``workers/resources.py``), and usage is
priced from it (``billing/ai_prices.py``). No feature names a model or a provider.

What must stay true:

* A model that is not listed cannot be configured, so its price and abilities are always known.
* Nothing here is a default. Which model runs is a setting, so a change needs no new code.
* A provider marked ``development_only`` can be deleted, with its models, and nothing else here
  changes.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from enum import StrEnum
from typing import Literal


class AiJob(StrEnum):
    """A kind of work done by a model. Its setting is ``ADAURA_AI_<NAME>``."""

    PLAN = "plan"
    COPY = "copy"
    REVIEW = "review"
    FASHION_MODEL = "fashion_model"
    FITTING = "fitting"
    VISUAL = "visual"
    EDIT = "edit"

    @property
    def setting(self) -> str:
        """The settings field that names the model of this work."""
        return f"ai_{self.value}"


Makes = Literal["text", "picture"]


@dataclass(frozen=True)
class Needs:
    """What a kind of work asks of its model: what it makes, and the fewest input pictures it
    must take. An ad picture may be sent more than one: the main one first, then references."""

    makes: Makes
    pictures_in: int = 0


NEEDS: Mapping[AiJob, Needs] = {
    AiJob.PLAN: Needs("text"),
    AiJob.COPY: Needs("text"),
    AiJob.REVIEW: Needs("text", pictures_in=1),
    AiJob.FASHION_MODEL: Needs("picture"),
    AiJob.FITTING: Needs("picture", pictures_in=2),
    AiJob.VISUAL: Needs("picture", pictures_in=1),
    AiJob.EDIT: Needs("picture", pictures_in=1),
}
PICTURE_JOBS = tuple(job for job, needs in NEEDS.items() if needs.makes == "picture")


@dataclass(frozen=True)
class Provider:
    # The worker settings that must be filled in before it can be called.
    credentials: tuple[str, ...] = ()
    # Never allowed in production.
    development_only: bool = False
    # The setting by which the owner confirms that its paid service is on. A free tier may use
    # what we send to improve the provider's products, so production needs this first.
    billing_setting: str | None = None
    # Just after the provider gives a used-up daily amount back. Midnight Pacific time, which
    # is Gemini's, is 07:00 UTC in summer and 08:00 in winter.
    daily_reset: time = time(8, 5, tzinfo=UTC)
    # The daily amount belongs to the account, so one model that used it up stops them all.
    # Otherwise each model has its own.
    shared_daily_amount: bool = False


GEMINI = "gemini"
CLOUDFLARE = "cloudflare"

PROVIDERS: Mapping[str, Provider] = {
    GEMINI: Provider(credentials=("gemini_api_key",), billing_setting="gemini_billing_confirmed"),
    CLOUDFLARE: Provider(development_only=True, daily_reset=time(0, 5, tzinfo=UTC),
                         shared_daily_amount=True),
}


def next_daily_reset(now: datetime, provider: str | None = None) -> datetime:
    """The next time the provider's daily amount has surely been given back, always after
    ``now``. Without a provider: the latest one's, when it is not known who ran out."""
    known = PROVIDERS.get(provider or "")
    at = known.daily_reset if known else max(p.daily_reset for p in PROVIDERS.values())
    today = datetime.combine(now.astimezone(UTC).date(), at)
    return today if today > now else today + timedelta(days=1)


@dataclass(frozen=True)
class ModelPrice:
    """USD micros per million input tokens, per million output tokens and per returned image.
    An image model is priced per image, so its output-token price is zero."""

    input_per_million: int
    output_per_million: int
    per_image: int = 0


@dataclass(frozen=True)
class Model:
    provider: str
    # Our name for it, stored with every result and usage row.
    name: str
    makes: Makes
    # The most input pictures it takes in one request.
    pictures_in: int
    price: ModelPrice

    @property
    def key(self) -> str:
        """How a setting names it."""
        return f"{self.provider}:{self.name}"

    def unfit(self, needs: Needs) -> str | None:
        """Why it cannot do this work, or None when it can."""
        if self.makes != needs.makes:
            return f"it makes a {self.makes}, and this work needs a {needs.makes}"
        if self.pictures_in < needs.pictures_in:
            return (f"it takes {self.pictures_in} input pictures, and this work needs "
                    f"{needs.pictures_in}")
        return None


# The day the prices below were read from the providers' pricing pages. Every usage row records
# it, so a later price change never rewrites history: change it with any price.
PRICES_READ_ON = "2026-12-28"

# Gemini's text models take far more pictures than we ever send; 14 is the published limit of
# its picture models. Free and paid use of a model cost the same here, so the daily caps count
# free calls as if they were paid.
_GEMINI_PICTURES = 14

MODELS: tuple[Model, ...] = (
    # Its price until 31 December 2026 is half of this one, which starts on 1 January 2027.
    Model(GEMINI, "gemini-3.6-flash", "text", _GEMINI_PICTURES, ModelPrice(1_500_000, 7_500_000)),
    Model(GEMINI, "gemini-3.5-flash-lite", "text", _GEMINI_PICTURES,
          ModelPrice(300_000, 2_500_000)),
    # Shut down by Google on 7 May 2027.
    Model(GEMINI, "gemini-3.1-flash-lite", "text", _GEMINI_PICTURES,
          ModelPrice(250_000, 1_500_000)),
    # Picture prices are for the 1K size; our adapter asks for no larger one.
    Model(GEMINI, "gemini-nano-banana-3", "picture", _GEMINI_PICTURES,
          ModelPrice(1_500_000, 0, 33_600)),
    Model(GEMINI, "gemini-3.1-flash-image", "picture", _GEMINI_PICTURES,
          ModelPrice(500_000, 0, 67_000)),
    Model(GEMINI, "gemini-3-pro-image", "picture", _GEMINI_PICTURES,
          ModelPrice(2_000_000, 0, 134_000)),
    # Development only. The price of a picture is the neurons we measured on 27 and 28 December
    # 2026 at $0.011 per 1,000, rounded up; Klein's has room for four input pictures.
    Model(CLOUDFLARE, "flux-2-klein-4b", "picture", 4, ModelPrice(0, 0, 2_200)),
    # Takes words only, so it can do nothing but create a fashion model.
    Model(CLOUDFLARE, "flux-1-schnell", "picture", 0, ModelPrice(0, 0, 2_000)),
)

_BY_KEY = {model.key: model for model in MODELS}


@dataclass(frozen=True)
class Choice:
    """What one kind of work uses: a listed model, fixture answers, or nothing."""

    provider: str
    model: Model | None = None

    @property
    def on(self) -> bool:
        return self.provider != "off"


OFF = Choice("off")
FIXTURE = Choice("fixture")


def read_choice(value: str) -> Choice:
    """A setting's text as a choice. The message never repeats the text: a key pasted into the
    wrong line must not reach a log."""
    text = value.strip()
    for plain in (OFF, FIXTURE):
        if text == plain.provider:
            return plain
    model = _BY_KEY.get(text)
    if model is None:
        raise ValueError(f"Use off, fixture or one of: {', '.join(_BY_KEY)}.")
    return Choice(model.provider, model)


def read_choices(value: str) -> tuple[Choice, ...]:
    """A setting's text as the model of the work and then its backups, separated by commas."""
    choices = tuple(read_choice(part) for part in value.split(","))
    if len(choices) > 1 and any(choice.model is None for choice in choices):
        raise ValueError("Use off and fixture alone: only a model can be or have a backup.")
    if len(set(choices)) < len(choices):
        raise ValueError("Name each model once.")
    return choices


def problem(job: AiJob, choice: Choice) -> str | None:
    """Why this choice cannot do this work, or None. Fixture answers fit every work."""
    reason = choice.model.unfit(NEEDS[job]) if choice.model else None
    return f"{choice.model.key} does not fit: {reason}" if choice.model and reason else None


def production_problem(choice: Choice, billing_confirmed: bool) -> str | None:
    """Why production refuses this choice, or None. ``billing_confirmed`` is the owner's word
    for the provider's ``billing_setting``."""
    if choice == FIXTURE:
        return "production refuses fixture AI answers"
    provider = PROVIDERS.get(choice.provider)
    if provider is None:
        return None
    if provider.development_only:
        return f"{choice.provider} is for development only"
    if provider.billing_setting and not billing_confirmed:
        return (f"{choice.provider} needs its paid service: switch billing on, then set "
                f"ADAURA_{provider.billing_setting.upper()}=true")
    return None
