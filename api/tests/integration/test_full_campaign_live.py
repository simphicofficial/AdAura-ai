"""One whole campaign on the models the settings name, from the plan to the approved ad.

It names no provider: run it before any change of a model, with the ``ADAURA_AI_*`` lines the
change would bring, as ``docs/agent/AI-MODELS.md`` says. Real worker processes make everything
through the queue, on the test project. ``ADAURA_LIVE_PICTURES`` (a folder) and
``ADAURA_LIVE_RESULTS`` (a file) keep the pictures and the texts for a person to judge; this
test only knows that every step came to its end and that no fixture answered.
"""

import asyncio
import os
import time
from datetime import date
from pathlib import Path
from uuid import UUID

import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.assets import PostgresAssetStore
from adaura.adapters.brand import PostgresBrandStore
from adaura.adapters.campaigns import PostgresCampaignStore
from adaura.adapters.fittings import PostgresFittingStore
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.models import PostgresModelStore
from adaura.adapters.occasions import PostgresOccasionStore
from adaura.adapters.planning import PostgresPlanStore
from adaura.adapters.storage import SupabaseStorage
from adaura.domain.ai_models import AiJob
from adaura.domain.brand.rules import plan_save
from adaura.domain.campaigns.campaigns import CampaignInputs, Objective, PresentationMode
from adaura.domain.creative.assets import AssetKind
from adaura.domain.creative.fitting import Decision
from adaura.domain.creative.generation import STAGE_APPROVED, ItemKind, SetStatus, check_request
from adaura.domain.planning.plans import PlanRequest, to_document
from adaura.settings import WorkerSettings
from tests.fixtures.tenants import Tenants
from tests.integration.gemini_live import keep
from tests.integration.processes import own_queue, succeeded
from tests.integration.review_desk import TEXT, VISUAL, Desk
from tests.integration.test_generation_cloud import GATE as SET_GATE
from tests.integration.test_generation_cloud import revision
from tests.integration.test_models_cloud import (  # noqa: F401 -- urls and tenants are fixtures
    BRAND,
    GATE,
    fitting_of,
    grant,
    member_of,
    run,
    sent,
    tenants,
    urls,
)

pytestmark = [pytest.mark.integration, pytest.mark.live]
ASSETS = Path(__file__).parents[3] / "Adaura-Design-Prototype" / "assets"
WHO = ("Studio model", "woman, about 28, long dark hair", "standing_front",
       "Warm and confident, for a clothing brand in Pakistan.")
INPUTS = CampaignInputs(
    "Eid emerald", Objective.SALES, "Emerald embroidered suit",
    "Three-piece emerald green suit in chiffon: a long shirt with gold embroidery, matching"
    " trousers and an embroidered dupatta.", PresentationMode.ON_MODEL)
MINUTES_10 = 600


def test_a_campaign_goes_from_the_plan_to_the_approved_ad(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    if os.getenv("ADAURA_RUN_LIVE_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_LIVE_TESTS=1 to call the real models.")
    settings = WorkerSettings()
    unreal = [job.setting for job in AiJob if settings.ai_choices(job)[0].model is None]
    if unreal:
        pytest.skip(f"Name a real model for {', '.join(unreal)}.")

    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        grant(urls[2], owner.business_id, 15)  # plan 1, model 4, fitting 4, three visuals 6
        jobs, assets = PostgresJobStore(api), PostgresAssetStore(api, storage)
        plans, models = PostgresPlanStore(api), PostgresModelStore(api)
        fittings, desk = PostgresFittingStore(api), Desk(api, wk, storage, owner)

        async def finished(step: str, job_id: UUID) -> None:
            started = time.monotonic()
            job = await succeeded(jobs, owner, job_id, MINUTES_10)
            print(f"\n{step}: {time.monotonic() - started:.0f} s, attempt {job.attempt}")

        async def kept(name: str, asset_id: UUID | None) -> None:
            data, _ = await desk.file(asset_id)
            if folder := os.getenv("ADAURA_LIVE_PICTURES"):
                (Path(folder) / f"campaign-{name}.png").write_bytes(data)

        brand = PostgresBrandStore(api)
        current = await brand.get(owner)
        await brand.save(owner, plan_save(current, BRAND, "finish", current.revision, None,
                                          owner.role), current.revision)
        campaign = (await PostgresCampaignStore(api).create(owner, INPUTS)).id
        desk.campaign = campaign

        # The plan for the next Eid, and the owner's approval of it (G1).
        page = await PostgresOccasionStore(api).page(
            owner, lambda _: (date.today(), date.today()))
        eid = next(entry for entry in page.calendar.catalog if entry.key == "eid_ul_fitr")
        await finished("plan", await plans.start(owner, campaign, PlanRequest(
            budget_minor=50_000, budget_kind="lifetime", currency="USD",
            occasion_id=eid.id)))
        [plan] = await plans.versions(owner, campaign) or []
        keep("campaign plan", plan.model or "", brief=to_document(plan.brief))
        approved = await plans.decide(owner, campaign, "g1", plan.version, plan.fingerprint,
                                      "approved", None)
        await finished("plan approval", approved.job_id)

        # The product, a fashion model made from words, and the garment on the model.
        product, check = await sent(assets, owner, AssetKind.PRODUCT,
                                    (ASSETS / "emerald-product-flatlay.png").read_bytes())
        await finished("product picture", check)
        await assets.save_creative_input(owner, campaign, [product], product, 0)
        made, job_id = await models.generate(owner, *WHO, GATE)
        await finished("fashion model", job_id)
        model = await models.get(owner, made.id)
        assert model is not None and model.usable
        await kept("model", model.asset_id)
        overview = await fittings.overview(owner, campaign)
        assert overview is not None
        await fittings.select_model(owner, campaign, model.id, overview.inputs.revision)
        fitting, job_id = await fittings.request(owner, campaign, GATE)
        await finished("fitting", job_id)
        worn = await fitting_of(fittings, owner, campaign, fitting.id)
        await kept("fitting", worn.result_asset_id)
        await fittings.decide(owner, campaign, worn.id, Decision.ACCEPTED, worn.revision)

        # Three pictures and three texts.
        requested, job_id = await desk.sets.request(
            owner, campaign, check_request(3, ["warm", "festive"], None),
            await revision(api, owner, campaign), SET_GATE)
        desk.set_id = requested.set.id
        await finished("ad set", job_id)
        done = await desk.sets.get(owner, campaign, desk.set_id)
        assert done is not None and done.set.status is SetStatus.COMPLETE

        # The batch worker scores all six; the best picture and the best text are approved (G2).
        started = time.monotonic()
        while True:
            listed = await desk.listed()
            if all(entry.review.done for entry in listed.entries):
                break
            assert time.monotonic() < started + MINUTES_10, listed
            await asyncio.sleep(2)
        print(f"\nscores: {time.monotonic() - started:.0f} s")
        best: dict[ItemKind, tuple[int, int]] = {}
        for entry in listed.entries:
            item = next(i for i in done.items if i.id == entry.item_id)
            version, review = done.versions[entry.review.version_id], entry.review
            assert review.status == "reviewed" and review.score is not None, review
            if item.kind is VISUAL:
                await kept(f"visual-{item.slot}", version.asset_id)
            keep(f"campaign {item.kind.value} {item.slot}", version.model or "",
                 text=version.copy, score=review.score, explanation=review.explanation,
                 criteria=review.criteria, findings=review.brand_findings)
            best[item.kind] = max(best.get(item.kind, (0, 0)), (review.score, item.slot))
        assert len(listed.entries) == 6
        await desk.select(owner, best[VISUAL][1], best[TEXT][1])
        assert (await desk.decide(owner)).stage == STAGE_APPROVED
        assert (await desk.sound()).approved

        used = await desk.rows("select capability, provider, model, outcome, count(*)"
                               " from adaura.ai_usage group by 1, 2, 3, 4 order by 1, 2, 3, 4")
        print("\n" + "\n".join(map(str, used)))
        assert "fixture" not in {provider for _, provider, *_ in used}

    with own_queue({}) as queue:
        queue.start_workers("interactive", "batch")
        run(urls, scenario, tenants)
