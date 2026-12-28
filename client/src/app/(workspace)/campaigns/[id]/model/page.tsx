import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { contentEditable, loadCampaign, onModel, planApproved } from "@/features/creative/load-campaign";
import { loadFittings, loadModels, loadQuote, MODELS_SHOWN, pictureLinks, read } from "@/features/creative/load-creative";
import { LockedStep } from "@/features/creative/locked-step";
import { type Fit, ModelStep } from "@/features/creative/model-step";
import { SkippedStep } from "@/features/creative/skipped-step";
import { routeFailure } from "@/features/identity/route-failure";
import type { CampaignDetail, FittingsOut } from "@/features/shared/api-types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Fashion model" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ models?: string }>;

export default async function ModelPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { models } = await searchParams;
  const loaded = await loadCampaign(id, "Fashion model");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Choose a <em>model.</em></>} />
      <CreativeSteps campaignId={c.id} onModel={onModel(c)} current="model" />
      {!planApproved(c) ? <LockedStep campaign={c} /> : !onModel(c) ? <SkippedStep campaignId={c.id} step="model step" /> : <Models campaign={c} all={models === "all"} />}
    </>
  );
}

function fitOf({ fittings, readiness }: FittingsOut): Fit {
  if (readiness.ready) return "accepted";
  if (fittings.some((fitting) => fitting.status === "generating")) return "generating";
  return fittings.some((fitting) => fitting.status === "generated" && fitting.matches_campaign) ? "review" : "none";
}

async function Models({ campaign: c, all }: { campaign: CampaignDetail; all: boolean }) {
  const [library, fittings, consent, model, fitting] = await Promise.all([
    loadModels(),
    loadFittings(c.id),
    read((client) => client.GET("/v1/models/consent")),
    loadQuote("model.generate"),
    loadQuote("fitting.generate"),
  ]);
  if (library.failure) return routeFailure(library.failure);
  if (fittings.failure) return routeFailure(fittings.failure);
  const { model: chosen, primary_asset_id: photo, campaign_revision: revision, can_edit: canEdit } = fittings.data;
  const shown = all ? library.data.models : library.data.models.filter((each, i) => i < MODELS_SHOWN || each.id === chosen?.id);
  const pictures = await pictureLinks([photo, chosen?.asset_id, ...shown.map((each) => each.asset_id)]);
  return (
    <ModelStep
      campaignId={c.id}
      models={shown}
      hidden={library.data.models.length - shown.length}
      pictures={pictures}
      chosen={chosen}
      revision={revision}
      mainPhoto={photo ? { id: photo, src: pictures[photo] } : null}
      fit={fitOf(fittings.data)}
      hasAds={["generating", "content_review", "content_approved"].includes(c.stage)}
      canEdit={canEdit && library.data.canEdit && contentEditable(c)}
      consent={consent.data ?? null}
      quotes={{ model, fitting }}
    />
  );
}
