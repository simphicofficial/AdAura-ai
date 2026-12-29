import "server-only";

import type { ItemOut, ReviewEntryOut, SelectionOut, SetDetailOut, SetOut, SetQuoteOut } from "@/features/shared/api-types";
import type { ApiFailure } from "@/server/api";
import { loadQuote, read } from "./load-creative";

export type Ads = {
  /** Every set of this campaign, newest first. */
  sets: SetOut[];
  /** The set on the screen, or null before the first one. */
  set: SetDetailOut | null;
  reviews: ReviewEntryOut[];
  selection: SelectionOut;
  /** The chosen picture and text, which may belong to an earlier set that is still current. */
  chosen: { picture: ItemOut | null; text: ItemOut | null };
};

const loadSet = (campaign_id: string, set_id: string) => read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/{set_id}", { params: { path: { campaign_id, set_id } } }));

export async function loadAds(campaignId: string, wanted?: string): Promise<{ data: Ads; failure?: never } | { data?: never; failure: ApiFailure }> {
  const path = { campaign_id: campaignId };
  const [sets, reviews, selection] = await Promise.all([
    read((client) => client.GET("/v1/campaigns/{campaign_id}/generations", { params: { path } })),
    read((client) => client.GET("/v1/campaigns/{campaign_id}/reviews", { params: { path } })),
    read((client) => client.GET("/v1/campaigns/{campaign_id}/selection", { params: { path } })),
  ]);
  const failure = sets.failure ?? reviews.failure ?? selection.failure;
  if (failure) return { failure };
  const list = sets.data!.sets;
  const shown = list.find((set) => set.id === wanted) ?? list[0];
  const { visual, copy_text } = selection.data!;
  // The review list names the set of every item it shows, also of a choice made in an earlier set.
  const setOf = (itemId: string | null) => reviews.data!.reviews.find((entry) => entry.item_id === itemId)?.set_id;
  const ids = [...new Set([shown?.id, setOf(visual.item_id), setOf(copy_text.item_id)].filter((id): id is string => Boolean(id)))];
  const details = await Promise.all(ids.map((id) => loadSet(campaignId, id)));
  const failed = shown && details[0]?.failure;
  if (failed) return { failure: failed };
  const items = details.flatMap((detail) => detail.data?.items ?? []);
  const item = (id: string | null) => items.find((each) => each.id === id) ?? null;
  return {
    data: {
      sets: list,
      set: (shown && details[0]?.data) ?? null,
      reviews: reviews.data!.reviews,
      selection: selection.data!,
      chosen: { picture: item(visual.item_id), text: item(copy_text.item_id) },
    },
  };
}

/** For each picture that carries text: the asset of the picture beneath it, so that a change can be shown before it is saved. */
export async function loadCleanPictures(campaign_id: string, set: SetDetailOut | null): Promise<Record<string, string>> {
  const carrying = (set?.items ?? []).filter((item) => item.version?.overlays.length);
  const found = await Promise.all(
    carrying.map(async ({ id, version }) => {
      const { data } = await read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/history", { params: { path: { campaign_id, set_id: set!.id, item_id: id } } }));
      const asset = data?.versions.find((entry) => entry.version.id === version!.parent_version_id)?.version.asset_id;
      return asset ? [[id, asset] as const] : [];
    }),
  );
  return Object.fromEntries(found.flat());
}

/** What a new set costs, for each number of pictures it may have. */
export async function loadSetQuotes(campaignId: string): Promise<SetQuoteOut[]> {
  const quotes = await Promise.all(
    [3, 4, 5].map((target_visuals) => read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/quote", { params: { path: { campaign_id: campaignId }, query: { target_visuals } } }))),
  );
  return quotes.flatMap((quote) => quote.data ?? []);
}

export async function loadItemQuotes() {
  const [again, edit, rewrite] = await Promise.all([loadQuote("creative.item_regenerate"), loadQuote("creative.item_edit"), loadQuote("creative.copy_regenerate")]);
  return { "creative.item_regenerate": again, "creative.item_edit": edit, "creative.copy_regenerate": rewrite };
}
export type ItemQuotes = Awaited<ReturnType<typeof loadItemQuotes>>;
