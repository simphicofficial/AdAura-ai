import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { FittingStep } from "@/features/creative/fitting-step";
import { loadCampaign, onModel } from "@/features/creative/load-campaign";
import { SkippedStep } from "@/features/creative/skipped-step";
import { PreviewNotice } from "@/features/preview/preview-notice";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Product fitting" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ state?: string }>;

export default async function FittingPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { state } = await searchParams;
  const loaded = await loadCampaign(id, "Product fitting");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  const base = `/campaigns/${c.id}/fitting`;
  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Virtual <em>fitting.</em></>} actions={
        <PreviewNotice className="mb-0"
          current={state === "failed" ? "failed" : "ready"}
          states={[
            { id: "ready", label: "Fitting ready", href: base },
            { id: "failed", label: "Fitting failed", href: `${base}?state=failed` },
          ]}
        />
      } />
      <CreativeSteps campaignId={c.id} onModel={onModel(c)} current="fitting" />
      {onModel(c) ? (
        <FittingStep key={state ?? "ready"} campaignId={c.id} canEdit={c.can_edit} failed={state === "failed"} />
      ) : (
        <SkippedStep campaignId={c.id} step="product fitting" />
      )}
    </>
  );
}
