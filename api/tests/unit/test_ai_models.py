"""The model list and the setting of each AI job (D58): what may be chosen, what fits which
work, and what stops AdAura from starting."""

import re
import sys
from datetime import UTC, datetime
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
    next_daily_reset,
    problem,
    read_choice,
    read_choices,
)
from adaura.settings import ApiSettings, Settings, WorkerSettings
from tests.unit.test_deploy_settings import API, WORKER

LITE = "gemini:gemini-3.5-flash-lite"
OLDER = "gemini:gemini-3.1-flash-lite"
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
    # And their backups: one for each text, one for creating a fashion model.
    for job in (AiJob.PLAN, AiJob.COPY, AiJob.REVIEW):
        assert problem(job, read_choice(OLDER)) is None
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
    assert split.ai_choices(AiJob.PLAN) == (read_choice(LITE),)
    assert split.ai_choices(AiJob.COPY) == (FIXTURE,)
    assert split.ai_choices(AiJob.EDIT) == (OFF,)
    assert split.ai_jobs_on == frozenset(AiJob) - {AiJob.EDIT}


def test_the_settings_are_read_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ADAURA_AI_PLAN", f" {LITE} , {OLDER}")
    monkeypatch.setenv("ADAURA_AI_COPY", "")
    monkeypatch.setenv("ADAURA_AI_PROVIDER", "fixture")
    settings = api()
    assert settings.ai_choices(AiJob.PLAN) == (read_choice(LITE), read_choice(OLDER))
    assert settings.ai_choices(AiJob.COPY) == (FIXTURE,)


@pytest.mark.parametrize(("value", "reason"), [
    (f"{LITE},{LITE}", "Name each model once"),
    (f"{LITE},fixture", "Use off and fixture alone"),
    ("off,fixture", "Use off and fixture alone"),
    (f"{LITE},", "Use off, fixture or one of"),
])
def test_a_list_of_models_that_makes_no_sense_is_refused(value: str, reason: str) -> None:
    with pytest.raises(ValidationError, match=reason):
        api(ai_plan=value)


def test_a_backup_must_fit_the_work_and_production_like_the_first() -> None:
    assert read_choices(f"{KLEIN},{SCHNELL}")[1] == read_choice(SCHNELL)
    assert api(ai_fashion_model=f"{KLEIN},{SCHNELL}")
    with pytest.raises(ValidationError, match="ADAURA_AI_FITTING: .*takes 0 input pictures"):
        api(ai_fitting=f"{KLEIN},{SCHNELL}")
    with pytest.raises(ValidationError, match="cloudflare is for development only"):
        api(environment="production", **API, ai_visual=f"{NANO},{KLEIN}",
            gemini_billing_confirmed=True)
    with pytest.raises(ValidationError, match="ADAURA_GEMINI_API_KEY"):
        worker(ai_fashion_model=f"{SCHNELL},{NANO}")


def test_each_provider_gives_its_daily_amount_back_at_its_own_time() -> None:
    now = datetime(2026, 12, 28, 23, 59, tzinfo=UTC)
    assert next_daily_reset(now, "cloudflare") == datetime(2026, 12, 29, 0, 5, tzinfo=UTC)
    assert next_daily_reset(now, "gemini") == datetime(2026, 12, 29, 8, 5, tzinfo=UTC)
    # Not known who ran out: the latest, so the wait is never too short.
    assert next_daily_reset(now) == next_daily_reset(now, "gemini")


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
    assert worker(ai_plan=LITE, gemini_api_key="k").ai_choices(AiJob.PLAN)[0].provider == "gemini"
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

    settings = worker(ai_provider="fixture", gemini_api_key="k", ai_plan=LITE,
                      ai_copy=f"{LITE},{OLDER}", ai_review=OLDER, ai_visual=NANO, ai_edit=NANO,
                      ai_fitting="off")
    monkeypatch.setattr(brokers, "settings", settings)
    monkeypatch.delitem(sys.modules, "adaura.workers.resources", raising=False)
    made = import_module("adaura.workers.resources")
    monkeypatch.delitem(sys.modules, "adaura.workers.resources")
    names = {name: [model.model for model in getattr(made, name).models]
             for name in ("planners", "copy_writers", "reviewers")}
    newer, older = "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"
    assert names == {"planners": [newer], "copy_writers": [newer, older], "reviewers": [older]}
    assert made.planners.first._text is made.copy_writers.first._text
    assert made.image_models[AiJob.VISUAL].first is made.image_models[AiJob.EDIT].first
    # What one kind of work learns about a model, every other knows.
    assert made.planners.availability is made.image_models[AiJob.VISUAL].availability
    # Every real model is looked up at start by the process that calls it, backups too.
    assert [m.model for m in made.chosen_models("interactive")] == [
        older, newer, "gemini-nano-banana-3"]
    assert [m.model for m in made.chosen_models("batch")] == [older]
    assert made.chosen_models("scheduler") == []
    assert {job: models.first.provider for job, models in made.image_models.items()} == {
        AiJob.FASHION_MODEL: "fixture", AiJob.FITTING: "off", AiJob.VISUAL: "gemini",
        AiJob.EDIT: "gemini"}
