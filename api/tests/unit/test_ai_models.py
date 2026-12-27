"""The model list and the setting of each AI job (D58): what may be chosen, what fits which
work, and what stops AdAura from starting."""

import re
import sys
from importlib import import_module
from typing import Any

import pytest
from pydantic import ValidationError

from adaura.domain.ai_models import (
    FIXTURE,
    MODELS,
    NEEDS,
    OFF,
    PICTURE_JOBS,
    PROVIDERS,
    AiJob,
    problem,
    read_choice,
)
from adaura.settings import ApiSettings, Settings, WorkerSettings
from tests.unit.test_deploy_settings import API, WORKER

LITE = "gemini:gemini-3.5-flash-lite"
NANO = "gemini:gemini-nano-banana-3"
KLEIN = "cloudflare:flux-2-klein-4b"
SCHNELL = "cloudflare:flux-1-schnell"


def api(**values: Any) -> ApiSettings:
    return ApiSettings(_env_file=None, **values)  # type: ignore[call-arg]


def worker(**values: Any) -> WorkerSettings:
    return WorkerSettings(_env_file=None, **values)  # type: ignore[call-arg]


# The list --------------------------------------------------------------------------------


def test_every_model_can_be_stored_priced_and_used_for_something() -> None:
    assert len({model.name for model in MODELS}) == len(MODELS)  # usage is priced by name
    for model in MODELS:
        assert re.fullmatch(r"[a-z_]{1,40}", model.provider) and len(model.name) <= 100
        assert model.provider in PROVIDERS
        price = model.price
        assert (price.per_image > 0) if model.makes == "picture" else (
            price.input_per_million > 0 and price.output_per_million > 0)
        assert any(model.unfit(needs) is None for needs in NEEDS.values())


def test_the_development_models_do_the_work_they_were_chosen_for() -> None:
    chosen = {**dict.fromkeys((AiJob.PLAN, AiJob.COPY, AiJob.REVIEW), LITE),
              **dict.fromkeys(PICTURE_JOBS, KLEIN)}
    assert chosen.keys() == set(AiJob)
    for job, model in chosen.items():
        assert problem(job, read_choice(model)) is None
    assert problem(AiJob.FASHION_MODEL, read_choice(SCHNELL)) is None


@pytest.mark.parametrize(("job", "model", "reason"), [
    # Schnell takes words only, so it cannot be shown the garment.
    (AiJob.FITTING, SCHNELL, "takes 0 input pictures, and this work needs 2"),
    (AiJob.VISUAL, SCHNELL, "takes 0 input pictures"),
    (AiJob.EDIT, SCHNELL, "takes 0 input pictures"),
    (AiJob.PLAN, KLEIN, "makes a picture, and this work needs a text"),
    (AiJob.REVIEW, NANO, "makes a picture"),
    (AiJob.VISUAL, LITE, "makes a text, and this work needs a picture"),
])
def test_a_model_that_cannot_do_the_work_stops_both_apps(job: AiJob, model: str,
                                                         reason: str) -> None:
    for start in (api, lambda **v: worker(gemini_api_key="k", **v)):
        with pytest.raises(ValidationError) as refused:
            start(**{job.setting: model})
        assert reason in str(refused.value)
        assert f"ADAURA_{job.setting.upper()}" in str(refused.value)


# The settings ------------------------------------------------------------------------------


def test_every_job_has_its_own_setting() -> None:
    fields = {name for name in Settings.model_fields if name.startswith("ai_")}
    assert {job.setting for job in AiJob} == fields - {
        "ai_provider", "ai_daily_calls_per_business", "ai_daily_usd_per_business",
        "ai_daily_usd_global"}


def test_a_job_without_a_setting_follows_the_default() -> None:
    assert api().ai_jobs_on == frozenset()
    split = api(ai_provider="fixture", ai_plan=LITE, ai_edit="off")
    assert split.ai_choice(AiJob.PLAN) == read_choice(LITE)
    assert split.ai_choice(AiJob.COPY) == FIXTURE and split.ai_choice(AiJob.EDIT) == OFF
    assert split.ai_jobs_on == frozenset(AiJob) - {AiJob.EDIT}


def test_the_settings_are_read_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ADAURA_AI_PLAN", f" {LITE} ")
    monkeypatch.setenv("ADAURA_AI_COPY", "")
    monkeypatch.setenv("ADAURA_AI_PROVIDER", "fixture")
    settings = api()
    assert settings.ai_choice(AiJob.PLAN).model == read_choice(LITE).model
    assert settings.ai_choice(AiJob.COPY) == FIXTURE


@pytest.mark.parametrize("value", ["gemini", "gemini:", "gemini-3.5-flash-lite",
                                   "gemini:gemini-2.5-flash", "AIzaSecretKey"])
def test_a_model_that_is_not_listed_is_refused_without_repeating_it(value: str) -> None:
    with pytest.raises(ValidationError) as refused:
        api(ai_plan=value)
    text = str(refused.value)
    assert LITE in text and "AIzaSecretKey" not in text


def test_a_worker_needs_the_key_of_a_provider_it_calls() -> None:
    with pytest.raises(ValidationError, match="ADAURA_GEMINI_API_KEY"):
        worker(ai_plan=LITE)
    # The value Terraform gives a secret nobody has filled in counts as missing.
    with pytest.raises(ValidationError, match="ADAURA_GEMINI_API_KEY"):
        worker(ai_plan=LITE, gemini_api_key="unset")
    assert worker(ai_plan=LITE, gemini_api_key="k").ai_choice(AiJob.PLAN).provider == "gemini"
    assert api(ai_plan=LITE)  # the API never calls a model, so it needs no key


# Production ------------------------------------------------------------------------------


@pytest.mark.parametrize(("values", "reason"), [
    ({"ai_provider": "fixture"}, "refuses fixture AI answers"),
    ({"ai_visual": "fixture"}, "refuses fixture AI answers"),
    ({"ai_visual": KLEIN}, "cloudflare is for development only"),
    ({"ai_visual": KLEIN, "gemini_billing_confirmed": True}, "for development only"),
    ({"ai_plan": LITE}, "ADAURA_GEMINI_BILLING_CONFIRMED=true"),
])
def test_production_refuses_free_and_made_up_answers(values: dict[str, Any],
                                                     reason: str) -> None:
    for start, needed in ((api, API), (worker, {**WORKER, "gemini_api_key": "k"})):
        with pytest.raises(ValidationError, match=reason):
            start(environment="production", **needed, **values)
        assert start(environment="mvp", **needed, **values)


def test_production_starts_with_paid_models_or_with_ai_off() -> None:
    assert api(environment="production", **API).ai_jobs_on == frozenset()
    paid = {**dict.fromkeys(("ai_plan", "ai_copy", "ai_review"), LITE),
            **{job.setting: NANO for job in PICTURE_JOBS}, "gemini_billing_confirmed": True}
    assert api(environment="production", **API, **paid).ai_jobs_on == frozenset(AiJob)
    assert worker(environment="production", **WORKER, gemini_api_key="k", **paid)


# The workers ------------------------------------------------------------------------------


def test_each_job_gets_its_model_and_equal_choices_share_one(
        monkeypatch: pytest.MonkeyPatch) -> None:
    from adaura.workers import brokers

    settings = worker(ai_provider="fixture", gemini_api_key="k", ai_plan=LITE, ai_copy=LITE,
                      ai_review="gemini:gemini-3.1-flash-lite", ai_visual=NANO, ai_edit=NANO,
                      ai_fitting="off")
    monkeypatch.setattr(brokers, "settings", settings)
    monkeypatch.delitem(sys.modules, "adaura.workers.resources", raising=False)
    made = import_module("adaura.workers.resources")
    monkeypatch.delitem(sys.modules, "adaura.workers.resources")
    assert (made.planner.model, made.copy_writer.model, made.reviewer.model) == (
        "gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite")
    assert made.planner._text is made.copy_writer._text
    assert made.image_models[AiJob.VISUAL] is made.image_models[AiJob.EDIT]
    assert {job: model.provider for job, model in made.image_models.items()} == {
        AiJob.FASHION_MODEL: "fixture", AiJob.FITTING: "off", AiJob.VISUAL: "gemini",
        AiJob.EDIT: "gemini"}
