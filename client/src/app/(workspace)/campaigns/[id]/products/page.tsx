import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { CreativeSteps } from "@/features/creative/creative-steps";
import { loadCampaign, onModel } from "@/features/creative/load-campaign";
import { ProductImages } from "@/features/creative/product-images";
import { PreviewNotice } from "@/features/preview/preview-notice";
import { productImages, sampleModels } from "@/features/preview/sample";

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
        <ProductImages key={state ?? "images"} initial={empty ? [] : productImages} canEdit={c.can_edit} modelLed={modelLed} nextHref={`/campaigns/${c.id}/${modelLed ? "model" : "studio"}`}>
          <section aria-labelledby="next-title" className="campaign-panel grid gap-4 rounded-[20px] border bg-card p-6 shadow-card">
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-seashell text-sm font-semibold text-rusty-spice">02</span>
              <div>
                <h2 id="next-title" className="text-xl font-semibold tracking-tight">{modelLed ? "Model" : "Product only"}</h2>
                <p className="text-sm text-muted-foreground">
                  {modelLed ? "Choose a model or create a profile for your fitting." : "The studio builds every visual from your main image."}
                </p>
              </div>
            </div>
            {modelLed && (
              <div className="flex flex-wrap items-start gap-3">
                {sampleModels.filter(model => model.status === "ready" && model.src).map(model => (
                  <Link key={model.id} href={`/campaigns/${c.id}/model`} className="grid w-32 gap-2 rounded-2xl border p-1.5 pb-3 text-center text-sm font-medium hover:border-crimson-carrot">
                    <Image src={model.src!} width={116} height={145} alt="" className="aspect-[4/5] w-full rounded-xl object-cover" />
                    {model.name}
                  </Link>
                ))}
                {c.can_edit && (
                  <Link href={`/campaigns/${c.id}/model#source-title`} className="grid w-32 self-stretch place-content-center gap-2 rounded-2xl border border-dashed border-accent-line bg-seashell/40 text-center text-sm font-medium text-rusty-spice">
                    <span aria-hidden className="text-xl">+</span>Create a model
                  </Link>
                )}
              </div>
            )}
          </section>
        </ProductImages>
      </div>
      <Link className="mt-5 inline-block text-sm font-medium" href={`/campaigns/${c.id}/plan`}>← Back to plan</Link>
    </>
  );
}
