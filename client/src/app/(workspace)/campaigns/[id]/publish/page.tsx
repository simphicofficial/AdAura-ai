import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { loadCampaign } from "@/features/creative/load-campaign";
import { PreviewNotice } from "@/features/preview/preview-notice";
import { PublishScreen, type PublishState } from "@/features/publishing/publish-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Publish" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ state?: string }>;

const states: { id: PublishState; label: string }[] = [
  { id: "setup", label: "Set up" },
  { id: "submitting", label: "Submitting" },
  { id: "review", label: "In Meta review" },
  { id: "live", label: "Scheduled" },
  { id: "partial", label: "Partial failure" },
  { id: "rejected", label: "Rejected" },
];

export default async function PublishPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { state } = await searchParams;
  const loaded = await loadCampaign(id, "Publish");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  const base = `/campaigns/${c.id}/publish`;
  const current = states.find((s) => s.id === state)?.id ?? "setup";
  return (
    <>
      <CampaignHeader campaign={c} active="publish" title={<>Publish <em>campaign.</em></>} actions={
        <PreviewNotice className="mb-0" current={current} states={states.map((s) => ({ ...s, href: s.id === "setup" ? base : `${base}?state=${s.id}` }))} />
      } />
      <PublishScreen key={current} campaignId={c.id} canPublish={c.can_edit} initial={current} />
    </>
  );
}
