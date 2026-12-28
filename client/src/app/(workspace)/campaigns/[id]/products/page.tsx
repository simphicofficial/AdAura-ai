import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { contentEditable, loadCampaign, onModel, planApproved } from "@/features/creative/load-campaign";
import { loadProductImages } from "@/features/creative/load-product-images";
import { LockedStep } from "@/features/creative/locked-step";
import { ProductImages } from "@/features/creative/product-images";
import { routeFailure } from "@/features/identity/route-failure";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Product images" };

type Params = Promise<{ id: string }>;

export default async function ProductsPage({ params }: { params: Params }) {
  const { id } = await params;
  const loaded = await loadCampaign(id, "Product images");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  const modelLed = onModel(c);
  const open = planApproved(c);
  const saved = open ? await loadProductImages(c.id) : null;

  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Product <em>photos.</em></>} />
      <CreativeSteps campaignId={c.id} onModel={modelLed} current="products" />
      {!saved ? (
        <LockedStep campaign={c} />
      ) : "failure" in saved ? (
        routeFailure(saved.failure)
      ) : (
        <ProductImages
          key={saved.revision}
          campaignId={c.id}
          saved={saved}
          canEdit={saved.canEdit && contentEditable(c)}
          modelLed={modelLed}
          hasAds={["generating", "content_review", "content_approved"].includes(c.stage)}
          nextHref={`/campaigns/${c.id}/${modelLed ? "model" : "studio"}`}
        />
      )}
    </>
  );
}
