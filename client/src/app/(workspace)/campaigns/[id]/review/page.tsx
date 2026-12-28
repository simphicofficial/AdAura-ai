import type { Metadata } from "next";
import Link from "next/link";
import { StatePanel } from "@/components/app/state-panel";
import { Button } from "@/components/ui/button";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { loadAds, loadItemQuotes } from "@/features/creative/load-ads";
import { contentEditable, loadCampaign, onModel, planApproved } from "@/features/creative/load-campaign";
import { loadFittings, pictureLinks, read } from "@/features/creative/load-creative";
import { LockedStep } from "@/features/creative/locked-step";
import { ReviewAd } from "@/features/creative/review-ad";
import { routeFailure } from "@/features/identity/route-failure";
import type { CampaignDetail } from "@/features/shared/api-types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Review ad" };

type Params = Promise<{ id: string }>;

// Only the API says what is approved. This page reads nothing from the address but the campaign.
export default async function ReviewPage({ params }: { params: Params }) {
  const { id } = await params;
  const loaded = await loadCampaign(id, "Review ad");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  return (
    <>
      <CampaignHeader campaign={c} active="review" title={<>Review <em>ad.</em></>} />
      {planApproved(c) ? <Review campaign={c} /> : <LockedStep campaign={c} />}
    </>
  );
}

async function Review({ campaign: c }: { campaign: CampaignDetail }) {
  const [ads, fittings, plans, quotes] = await Promise.all([
    loadAds(c.id),
    onModel(c) ? loadFittings(c.id) : null,
    read((client) => client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path: { campaign_id: c.id } } })),
    loadItemQuotes(),
  ]);
  const failure = ads.failure ?? fittings?.failure ?? plans.failure;
  if (failure) return routeFailure(failure);
  const { picture, text } = ads.data!.chosen;
  if (!picture || !text) {
    const made = ads.data!.set !== null;
    return (
      <section className="campaign-panel">
        <StatePanel
          kind="empty"
          title={made ? <>Choose your <em>ad first.</em></> : <>There is no <em>ad yet.</em></>}
          description={made ? "Pick one picture and one text. Then you review and approve them here." : "Make your ads, then choose a picture and a text to review here."}
          actions={
            <Button asChild>
              <Link href={`/campaigns/${c.id}/studio`}>Go to ads</Link>
            </Button>
          }
        />
      </section>
    );
  }
  const src = picture.version?.asset_id ? (await pictureLinks([picture.version.asset_id]))[picture.version.asset_id] : undefined;
  const all = fittings?.data?.fittings ?? [];
  const used = all.findIndex((fitting) => fitting.id === fittings?.data?.readiness.accepted_fitting_id);
  const plan = plans.data!.decisions.find((each) => each.gate === "g1" && each.standing)?.target_version ?? null;
  return <ReviewAd campaignId={c.id} ads={ads.data!} picture={picture} text={text} src={src} plan={plan} fitting={used < 0 ? null : all.length - used} quotes={quotes} canDecide={contentEditable(c)} />;
}
