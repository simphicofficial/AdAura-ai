import type { Metadata } from "next";
import { DecisionPanel, Eyebrow } from "@/components/app/page";
import { SparkleIcon } from "@/components/icons";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { loadCampaign, onModel } from "@/features/creative/load-campaign";
import { loadProductImages } from "@/features/creative/load-product-images";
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
  const saved = await loadProductImages(c.id);

  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={c.name} />
      <CreativeSteps campaignId={c.id} onModel={modelLed} current="products" />
      {"failure" in saved ? (
        routeFailure(saved.failure)
      ) : (
        <ProductImages
          key={saved.revision}
          campaignId={c.id}
          saved={saved}
          back={{ href: `/campaigns/${c.id}/plan`, label: "Back to plan" }}
          nextHref={`/campaigns/${c.id}/${modelLed ? "model" : "studio"}`}
        >
          <DecisionPanel aria-labelledby="next-title" className="xl:sticky xl:top-24">
            <Eyebrow className="text-panel-muted">What happens next</Eyebrow>
            <h2 id="next-title" className="text-xl font-extrabold">
              {modelLed ? "Choose a fashion model, then fit your product" : "Generate visuals and copy from your main image"}
            </h2>
            <p className="text-sm text-panel-muted">
              {modelLed
                ? "Your brief shows the product on a model. Pick or create a model, and AdAura fits your main image onto them before the studio."
                : "Your brief shows the product on its own, so the model steps are skipped. The studio builds every visual from your main image."}
            </p>
            <ol className="grid gap-2.5 text-sm">
              {(modelLed ? ["Fashion model", "Product fitting", "Creative studio", "Review and approve"] : ["Creative studio", "Review and approve"]).map(
                (label, i) => (
                  <li key={label} className="flex items-center gap-3">
                    <span className="grid size-6 place-items-center rounded-full bg-white/10 text-xs font-bold">{i + 1}</span>
                    {label}
                  </li>
                ),
              )}
            </ol>
            <p className="flex items-start gap-2.5 rounded-xl bg-white/[0.07] px-3.5 py-3 text-sm text-panel-muted">
              <SparkleIcon className="mt-0.5 size-4 shrink-0 text-sun" />
              Nothing is generated until you ask, and every price is shown first.
            </p>
          </DecisionPanel>
        </ProductImages>
      )}
    </>
  );
}
