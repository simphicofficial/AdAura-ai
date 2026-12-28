import type { Metadata } from "next";
import { FormMessage } from "@/components/app/page";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { AdsBoard } from "@/features/creative/ads-board";
import { type Ads, loadAds, loadItemQuotes, loadSetQuotes } from "@/features/creative/load-ads";
import { contentEditable, loadCampaign, onModel, planApproved } from "@/features/creative/load-campaign";
import { loadFittings, pictureLinks } from "@/features/creative/load-creative";
import { LockedStep } from "@/features/creative/locked-step";
import { FirstAds, type Missing } from "@/features/creative/new-ads";
import { routeFailure } from "@/features/identity/route-failure";
import type { CampaignDetail, FittingsOut } from "@/features/shared/api-types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ads" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ set?: string }>;

export default async function StudioPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ id }, { set }] = await Promise.all([params, searchParams]);
  const loaded = await loadCampaign(id, "Ads");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Ad <em>studio.</em></>} />
      {planApproved(c) ? <Studio campaign={c} wanted={set} /> : <LockedStep campaign={c} />}
    </>
  );
}

/** What a set is made from and is not there yet. */
function missingFor(campaign: CampaignDetail, inputs: FittingsOut): Missing[] {
  const base = `/campaigns/${campaign.id}`;
  if (!inputs.primary_asset_id) return [{ label: "Add your product photos", href: `${base}/products` }];
  if (!onModel(campaign) || inputs.readiness.accepted_fitting_id) return [];
  return [inputs.model?.usable ? { label: "Check and use a fitting", href: `${base}/fitting` } : { label: "Choose a model", href: `${base}/model` }];
}

async function Studio({ campaign: c, wanted }: { campaign: CampaignDetail; wanted?: string }) {
  const [ads, inputs, setQuotes, itemQuotes] = await Promise.all([loadAds(c.id, wanted), loadFittings(c.id), loadSetQuotes(c.id), loadItemQuotes()]);
  const failure = ads.failure ?? inputs.failure;
  if (failure) return routeFailure(failure);
  const { set } = ads.data!;
  const shared = { campaignId: c.id, revision: c.revision, missing: missingFor(c, inputs.data!), canEdit: contentEditable(c) };
  if (!set || set.status === "failed")
    return (
      <FirstAds
        {...shared}
        quotes={setQuotes}
        notice={set && <FormMessage tone="error">{set.failure_message ?? "The ads could not be made."} You were not charged. Try again.</FormMessage>}
      />
    );
  const pictures = await pictureLinks([...set.items, ads.data!.chosen.picture].map((item) => item?.version?.asset_id));
  return <AdsBoard key={set.id} {...shared} objective={c.objective} ads={ads.data as Ads & { set: typeof set }} pictures={pictures} setQuotes={setQuotes} itemQuotes={itemQuotes} />;
}
