import type { Metadata } from "next";
import Link from "next/link";
import { StatePanel } from "@/components/app/state-panel";
import { Button } from "@/components/ui/button";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { ctaLabels } from "@/features/creative/ad-words";
import { loadAds } from "@/features/creative/load-ads";
import { loadCampaign, planApproved } from "@/features/creative/load-campaign";
import { destination } from "@/features/creative/drafts";
import { pictureLinks, read } from "@/features/creative/load-creative";
import { LockedStep } from "@/features/creative/locked-step";
import { routeFailure } from "@/features/identity/route-failure";
import { PublishScreen } from "@/features/publishing/publish-screen";
import type { CampaignDetail } from "@/features/shared/api-types";
import { objectiveLabels } from "@/features/shared/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Publish" };

type Params = Promise<{ id: string }>;

export default async function PublishPage({ params }: { params: Params }) {
  const { id } = await params;
  const loaded = await loadCampaign(id, "Publish");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  return (
    <>
      <CampaignHeader campaign={c} active="publish" title={<>Publish <em>campaign.</em></>} status={c.stage === "content_approved" ? "Ad approved" : undefined} />
      {planApproved(c) ? <Publish campaign={c} /> : <LockedStep campaign={c} />}
    </>
  );
}

async function Publish({ campaign: c }: { campaign: CampaignDetail }) {
  const path = { campaign_id: c.id };
  const [ads, plans, brand] = await Promise.all([
    loadAds(c.id),
    read((client) => client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path } })),
    read((client) => client.GET("/v1/brand")),
  ]);
  const failure = ads.failure ?? plans.failure;
  if (failure) return routeFailure(failure);
  const { chosen, selection } = ads.data!;
  const copy = chosen.text?.version?.copy_text;
  // Only the API says what is approved (G2). Without it there is nothing to schedule.
  if (!selection.approved || !chosen.picture?.version || !copy)
    return (
      <section className="campaign-panel">
        <StatePanel
          kind="permission"
          title={
            <>
              Approve your <em>ad first.</em>
            </>
          }
          description="A schedule is made for the approved picture and text. Review the ad, approve it, then come back here."
          actions={
            <Button asChild>
              <Link href={`/campaigns/${c.id}/review`}>Go to review</Link>
            </Button>
          }
        />
      </section>
    );
  const version = plans.data!.decisions.find((each) => each.gate === "g1" && each.standing)?.target_version ?? plans.data!.versions[0]?.version;
  const plan = version === undefined ? null : await read((client) => client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { ...path, version } } }));
  if (!plan?.data) return routeFailure(plan?.failure ?? { status: 503, code: "api_unavailable", message: "" });
  const { audience, starts_on, days, total_minor, budget, occasion } = plan.data.brief;
  const asset = chosen.picture.version.asset_id;
  return (
    <PublishScreen
      campaign={{ id: c.id, name: c.name, product: c.product_name, objective: objectiveLabels[c.objective] ?? c.objective }}
      brand={brand.data?.fields.brand_name ?? ""}
      plan={{ audience, starts_on, days, total: Math.round(total_minor / 100), currency: budget.currency, occasion: occasion?.name ?? "" }}
      ad={{ src: asset ? (await pictureLinks([asset]))[asset] : undefined, headline: copy.headline, caption: copy.primary_text, description: copy.description, hashtags: copy.hashtags.join(" "), cta: ctaLabels[copy.cta] ?? copy.cta }}
      url={destination(selection.destination_url ?? "")}
      canEdit={c.can_edit}
    />
  );
}
