import type { Metadata } from "next";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { loadAds, loadCleanPictures } from "@/features/creative/load-ads";
import { contentEditable, loadCampaign, onModel, planApproved } from "@/features/creative/load-campaign";
import { loadFittings, loadModels, loadQuote, pictureLinks, read } from "@/features/creative/load-creative";
import { loadProductImages } from "@/features/creative/load-product-images";
import { LockedStep } from "@/features/creative/locked-step";
import { Studio } from "@/features/creative/studio";
import { routeFailure } from "@/features/identity/route-failure";
import type { CampaignDetail } from "@/features/shared/api-types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Photos & ads" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ edit?: string }>;

/** Two rows of five, with "Product only" in the first place. */
const MODELS_SHOWN = 9;

export default async function ProductsPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ id }, { edit }] = await Promise.all([params, searchParams]);
  const loaded = await loadCampaign(id, "Photos & ads");
  if (!loaded.campaign) return loaded.fallback;
  const c = loaded.campaign;
  return (
    <>
      <CampaignHeader campaign={c} active="creative" title={<>Photos <em>&amp; ads.</em></>} status="Creative studio" />
      {planApproved(c) ? <PhotosAndAds campaign={c} startAtContent={edit === "content"} /> : <LockedStep campaign={c} />}
    </>
  );
}

async function PhotosAndAds({ campaign: c, startAtContent }: { campaign: CampaignDetail; startAtContent: boolean }) {
  const [saved, library, inputs, ads, consent, modelQuote, rewriteQuote, brand] = await Promise.all([
    loadProductImages(c.id),
    loadModels(),
    loadFittings(c.id),
    loadAds(c.id),
    read((client) => client.GET("/v1/models/consent")),
    loadQuote("model.generate"),
    loadQuote("creative.copy_regenerate"),
    read((client) => client.GET("/v1/brand")),
  ]);
  if ("failure" in saved) return routeFailure(saved.failure);
  const failure = library.failure ?? inputs.failure ?? ads.failure;
  if (failure) return routeFailure(failure);
  const chosen = inputs.data!.model;
  const usable = library.data!.models.filter((each) => each.usable && each.asset_id);
  // The chosen model comes first, so it is never among those left out.
  const shown = [...usable.filter((each) => each.id === chosen?.id), ...usable.filter((each) => each.id !== chosen?.id)].slice(0, MODELS_SHOWN);
  const { set } = ads.data!;
  const clean = await loadCleanPictures(c.id, set);
  const pictures = await pictureLinks([...Object.values(clean), ...shown.map((each) => each.asset_id), ...(set?.items ?? []).map((item) => item.version?.asset_id)]);
  return (
    <Studio
      campaign={{ id: c.id, name: c.name, product: c.product_name, objective: c.objective, onModel: onModel(c) }}
      brand={brand.data?.fields.brand_name ?? ""}
      saved={saved}
      models={shown.flatMap((each) => (pictures[each.asset_id!] ? [{ id: each.id, name: each.display_name, src: pictures[each.asset_id!] }] : []))}
      moreModels={usable.length > shown.length}
      chosenModel={chosen?.id ?? null}
      ads={ads.data!}
      pictures={pictures}
      clean={clean}
      accent={brand.data?.fields.accent_color ?? null}
      consent={consent.data ?? null}
      modelQuote={modelQuote}
      rewriteQuote={rewriteQuote}
      canEdit={saved.canEdit && contentEditable(c)}
      startAtContent={startAtContent}
    />
  );
}
