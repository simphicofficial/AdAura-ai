import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { ContentReview } from "@/features/creative/content-review";
import { loadCampaign } from "@/features/creative/load-campaign";
import { PreviewNotice } from "@/features/preview/preview-notice";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Content review" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ state?: string }>;

export default async function ReviewPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { state } = await searchParams;
  const loaded = await loadCampaign(id, "Content review");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  const base = `/campaigns/${c.id}/review`;
  const current = state === "blocked" || state === "approved" ? state : "ready";
  return (
    <>
      <CampaignHeader campaign={c} active="review" title={<>Review <em>ad.</em></>} actions={
        <PreviewNotice className="mb-0"
          current={current}
          states={[
            { id: "ready", label: "Ready to approve", href: base },
            { id: "blocked", label: "Blocked", href: `${base}?state=blocked` },
            { id: "approved", label: "Approved", href: `${base}?state=approved` },
          ]}
        />
      } />
      <ContentReview name={c.name} product={c.product_name}
        key={current}
        campaignId={c.id}
        canApprove={c.can_edit}
        blocked={current === "blocked"}
        initialDecision={current === "approved" ? "approved" : undefined}
      />
    </>
  );
}
