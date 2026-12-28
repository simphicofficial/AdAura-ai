"use server";

import type { SetQuoteOut } from "@/features/shared/api-types";
import { chooseAd, editText, type TextEdit } from "./ad-actions";
import type { CommandResult } from "./command";
import { saveProductImages } from "./image-actions";
import { loadSetQuotes } from "./load-ads";
import { loadFittings, read } from "./load-creative";
import { chooseModel } from "./model-actions";

export type Prepared = { ok: true; next: "ready"; revision: number; quotes: SetQuoteOut[] } | { ok: true; next: "model" | "fitting" } | { ok: false; code: string; message: string };

const refusal = (code: string | undefined, message: string): Prepared => ({ ok: false, code: code ?? "", message });

/** Before pictures are made: stores the photos and model on the screen, then says what is still missing. Free. */
export async function prepareAds(key: string, campaignId: string, wanted: { photos: { assetIds: string[]; mainId: string; revision: number } | null; modelId: string | null }): Promise<Prepared> {
  if (wanted.photos) {
    const saved = await saveProductImages(campaignId, wanted.photos);
    if (saved.status !== "saved") return refusal(saved.code, saved.message ?? "The images could not be saved.");
  }
  let inputs = await loadFittings(campaignId);
  if (wanted.modelId && inputs.data && inputs.data.model?.id !== wanted.modelId) {
    const chosen = await chooseModel(key, campaignId, wanted.modelId, inputs.data.campaign_revision);
    if (!chosen.ok) return refusal(chosen.code, chosen.message);
    inputs = await loadFittings(campaignId);
  }
  const campaign = await read((client) => client.GET("/v1/campaigns/{campaign_id}", { params: { path: { campaign_id: campaignId } } }));
  if (!inputs.data || !campaign.data) return refusal("api_unavailable", "AdAura could not be reached. Try again.");
  if (campaign.data.presentation_mode === "on_model" && !inputs.data.readiness.accepted_fitting_id) return { ok: true, next: inputs.data.model?.usable ? "fitting" : "model" };
  return { ok: true, next: "ready", revision: campaign.data.revision, quotes: await loadSetQuotes(campaignId) };
}

export type Finished = {
  setId: string;
  pictureVersion: string;
  text: { itemId: string; version: number; versionId: string };
  /** The member's words, when they differ from the stored text. */
  copy: TextEdit | null;
  revision: number;
  /** This picture and text are the chosen ones already. */
  chosen: boolean;
};

/** Free: stores the edited text as a new version, then makes this picture and text the ad to review. */
export async function finishAd(key: string, campaignId: string, ad: Finished): Promise<CommandResult> {
  let { revision } = ad;
  let textVersion = ad.text.versionId;
  if (ad.copy) {
    const edited = await editText(key, { campaignId, setId: ad.setId, itemId: ad.text.itemId, version: ad.text.version }, ad.copy);
    if (!edited.ok) return edited;
    const path = { campaign_id: campaignId };
    const later = (message: string): CommandResult => ({ ok: false, code: "api_unavailable", message, repeat: true, fields: {}, findings: [] });
    // The new version is made by a background job, and only the version an item shows can be chosen.
    let made: string | undefined;
    for (let tries = 0; !made && tries < 20; tries++) {
      if (tries) await new Promise((wait) => setTimeout(wait, 500));
      const set = await read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/{set_id}", { params: { path: { ...path, set_id: ad.setId } } }));
      const item = set.data?.items.find((each) => each.id === ad.text.itemId);
      if (item?.version && item.version.number > ad.text.version) made = item.version.id;
      else if (item?.operation?.status === "failed") return { ...later(item.operation.failure_message ?? "The text could not be saved. Try again."), code: "edit_failed", repeat: false } as CommandResult;
    }
    if (!made) return later("Your text is still being saved. Wait a moment, then continue again.");
    const selection = await read((client) => client.GET("/v1/campaigns/{campaign_id}/selection", { params: { path } }));
    if (!selection.data) return later("Your text is saved, but the ad could not be chosen. Try again.");
    textVersion = made;
    revision = selection.data.revision;
  } else if (ad.chosen) return { ok: true };
  // A second command needs its own key, and the same one again when this is repeated.
  const second = key.slice(0, -1) + (key.endsWith("0") ? "1" : "0");
  return chooseAd(second, campaignId, ad.pictureVersion, textVersion, revision);
}
