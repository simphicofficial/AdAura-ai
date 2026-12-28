import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { FittingStep } from "@/features/creative/fitting-step";
import { contentEditable, hasAds, loadCampaign, onModel, planApproved } from "@/features/creative/load-campaign";
import { loadFittings, loadQuote, pictureLinks } from "@/features/creative/load-creative";
import { LockedStep } from "@/features/creative/locked-step";
import { SkippedStep } from "@/features/creative/skipped-step";
import { routeFailure } from "@/features/identity/route-failure";
import type { CampaignDetail } from "@/features/shared/api-types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Product fitting" };

type Params = Promise<{ id: string }>;

export default async function FittingPage({ params }: { params: Params }) {
  const { id } = await params;
  const loaded = await loadCampaign(id, "Product fitting");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Virtual <em>fitting.</em></>} />
      <CreativeSteps campaignId={c.id} onModel={onModel(c)} current="fitting" />
      {!planApproved(c) ? <LockedStep campaign={c} /> : !onModel(c) ? <SkippedStep campaignId={c.id} step="product fitting" /> : <Fitting campaign={c} />}
    </>
  );
}

async function Fitting({ campaign: c }: { campaign: CampaignDetail }) {
  const [{ data, failure }, quote] = await Promise.all([loadFittings(c.id), loadQuote("fitting.generate")]);
  if (failure) return routeFailure(failure);
  const pictures = await pictureLinks([data.primary_asset_id, data.model?.asset_id, ...data.fittings.slice(0, 8).map((fitting) => fitting.result_asset_id)]);
  return <FittingStep campaignId={c.id} data={data} pictures={pictures} quote={quote} hasAds={hasAds(c)} canEdit={data.can_edit && data.can_decide && contentEditable(c)} />;
}
