import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { loadCampaign, onModel } from "@/features/creative/load-campaign";
import { ModelStep } from "@/features/creative/model-step";
import { SkippedStep } from "@/features/creative/skipped-step";
import { PreviewNotice } from "@/features/preview/preview-notice";
import { sampleModels } from "@/features/preview/sample";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Fashion model" };

type Params = Promise<{ id: string }>;

export default async function ModelPage({ params }: { params: Params }) {
  const { id } = await params;
  const loaded = await loadCampaign(id, "Fashion model");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Choose a <em>model.</em></>} actions={
        <PreviewNotice className="mb-0" />
      } />
      <CreativeSteps campaignId={c.id} onModel={onModel(c)} current="model" />
      {onModel(c) ? <ModelStep campaignId={c.id} initial={sampleModels} canEdit={c.can_edit} /> : <SkippedStep campaignId={c.id} step="model step" />}
    </>
  );
}
