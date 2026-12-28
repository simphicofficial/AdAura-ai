import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { loadCampaign, onModel } from "@/features/creative/load-campaign";
import { Studio } from "@/features/creative/studio";
import { PreviewNotice } from "@/features/preview/preview-notice";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Creative studio" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ state?: string }>;

export default async function StudioPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { state } = await searchParams;
  const loaded = await loadCampaign(id, "Creative studio");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  const base = `/campaigns/${c.id}/studio`;
  const current = state === "empty" || state === "approved" ? state : "set";
  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Ad <em>studio.</em></>} actions={
        <PreviewNotice className="mb-0"
          current={current}
          states={[
            { id: "empty", label: "No set yet", href: `${base}?state=empty` },
            { id: "set", label: "Set ready", href: base },
            { id: "approved", label: "Already approved", href: `${base}?state=approved` },
          ]}
        />
      } />
      <CreativeSteps campaignId={c.id} onModel={onModel(c)} current="studio" />
      <Studio key={current} campaignId={c.id} canEdit={c.can_edit} startEmpty={current === "empty"} approved={current === "approved"} />
    </>
  );
}
