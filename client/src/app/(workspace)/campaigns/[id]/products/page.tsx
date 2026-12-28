import type { Metadata } from "next";
import { DecisionPanel, Eyebrow } from "@/components/app/page";
import { SparkleIcon } from "@/components/icons";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps, StepFooter } from "@/features/creative/creative-steps";
import { loadCampaign, onModel } from "@/features/creative/load-campaign";
import { ProductImages } from "@/features/creative/product-images";
import { PreviewNotice } from "@/features/preview/preview-notice";
import { productImages } from "@/features/preview/sample";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Product images" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ state?: string }>;

export default async function ProductsPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { state } = await searchParams;
  const loaded = await loadCampaign(id, "Product images");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  const modelLed = onModel(c);
  const empty = state === "empty";
  const base = `/campaigns/${c.id}/products`;

  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Photos <em>&amp; ads.</em></>} actions={
        <PreviewNotice className="mb-0"
          current={empty ? "empty" : "images"}
          states={[
            { id: "images", label: "Two images", href: base },
            { id: "empty", label: "No images yet", href: `${base}?state=empty` },
          ]}
        />
      } />
      <CreativeSteps campaignId={c.id} onModel={modelLed} current="products" />
      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <ProductImages key={state ?? "images"} initial={empty ? [] : productImages} canEdit={c.can_edit}>
        <DecisionPanel light aria-labelledby="next-title" className="xl:sticky xl:top-6">
          <Eyebrow className="text-muted-foreground">What happens next</Eyebrow>
          <h2 id="next-title" className="text-xl font-extrabold">
            {modelLed ? "Choose a fashion model, then fit your product" : "Generate visuals and copy from your main image"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {modelLed
              ? "Your brief shows the product on a model. Pick or create a model, and AdAura fits your main image onto them before the studio."
              : "Your brief shows the product on its own, so the model steps are skipped. The studio builds every visual from your main image."}
          </p>
          <ol className="grid gap-2.5 text-sm">
            {(modelLed ? ["Fashion model", "Product fitting", "Creative studio", "Review and approve"] : ["Creative studio", "Review and approve"]).map(
              (label, i) => (
                <li key={label} className="flex items-center gap-3">
                  <span className="grid size-6 place-items-center rounded-full bg-white text-xs font-bold">{i + 1}</span>
                  {label}
                </li>
              ),
            )}
          </ol>
          <p className="flex items-start gap-2.5 rounded-xl bg-card px-3.5 py-3 text-sm text-muted-foreground">
            <SparkleIcon className="mt-0.5 size-4 shrink-0 text-sun" />
            Nothing is generated until you ask, and every price is shown first.
          </p>
        </DecisionPanel>
        </ProductImages>
      </div>
      <StepFooter
        back={{ href: `/campaigns/${c.id}/plan`, label: "Back to plan" }}
        next={{
          href: `/campaigns/${c.id}/${modelLed ? "model" : "studio"}`,
          label: "Save images and continue",
          disabled: empty,
          hint: empty ? "Add at least one image to continue." : undefined,
        }}
      />
    </>
  );
}
