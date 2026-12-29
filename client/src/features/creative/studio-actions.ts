"use server";

import type { SetQuoteOut } from "@/features/shared/api-types";
import { addPictureText, chooseAd, editText, type Item, type TextEdit } from "./ad-actions";
import type { CommandResult } from "./command";
import { saveProductImages } from "./image-actions";
import { loadSetQuotes } from "./load-ads";
import { loadFittings, read } from "./load-creative";
import { chooseModel } from "./model-actions";
import { placeCode, type PictureText } from "./picture-text";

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

type Shown = { itemId: string; version: number; versionId: string };

export type Finished = {
  setId: string;
  picture: Shown;
  /** The words the picture should carry, null to take them off, or left out when it has them already. */
  pictureText?: PictureText;
  text: Shown;
  /** The member's words, when they differ from the stored text. */
  copy: TextEdit | null;
  revision: number;
  /** The page the ad's button opens. */
  link: string;
  /** This picture, text and page are the chosen ones already. */
  chosen: boolean;
};

type Refused = Extract<CommandResult, { ok: false }>;
const later = (message: string): Refused => ({ ok: false, code: "api_unavailable", message, repeat: true, fields: {}, findings: [] });

/** Each command of one step needs its own key, and the same one again when the step is repeated. */
const keyOf = (key: string, step: number) => key.slice(0, -1) + ((parseInt(key.slice(-1), 16) + step) % 16).toString(16);

/** Changes one item, then waits for its new version: a background worker makes it, and only a shown version can be chosen. */
async function newVersion(campaignId: string, setId: string, shown: Shown, change: (item: Item) => Promise<CommandResult>): Promise<string | Refused> {
  const sent = await change({ campaignId, setId, itemId: shown.itemId, version: shown.version });
  if (!sent.ok) return sent;
  for (let tries = 0; tries < 40; tries++) {
    if (tries) await new Promise((wait) => setTimeout(wait, 500));
    const set = await read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/{set_id}", { params: { path: { campaign_id: campaignId, set_id: setId } } }));
    const item = set.data?.items.find((each) => each.id === shown.itemId);
    if (item?.version && item.version.number > shown.version) return item.version.id;
    if (item?.operation?.status === "failed") return { ...later(item.operation.failure_message ?? "Your change could not be saved. Try again."), code: "edit_failed", repeat: false };
  }
  return later("Your ad is still being saved. Wait a moment, then continue again.");
}

/** Free: stores the changed words on the picture and in the text as new versions, then makes them the ad to review. */
export async function finishAd(key: string, campaignId: string, ad: Finished): Promise<CommandResult> {
  const { copy, pictureText: words } = ad;
  const edited = copy !== null || words !== undefined;
  if (!edited && ad.chosen) return { ok: true };
  const [picture, text] = await Promise.all([
    words === undefined
      ? ad.picture.versionId
      : newVersion(campaignId, ad.setId, ad.picture, (item) => addPictureText(keyOf(key, 2), item, words ? { kind: "message", text: words.text, spot: placeCode(words.spot) } : { kind: "none" })),
    copy ? newVersion(campaignId, ad.setId, ad.text, (item) => editText(key, item, copy)) : ad.text.versionId,
  ]);
  if (typeof picture !== "string") return picture;
  if (typeof text !== "string") return text;
  let { revision } = ad;
  if (edited) {
    const selection = await read((client) => client.GET("/v1/campaigns/{campaign_id}/selection", { params: { path: { campaign_id: campaignId } } }));
    if (!selection.data) return later("Your changes are saved, but the ad could not be chosen. Try again.");
    revision = selection.data.revision;
  }
  return chooseAd(keyOf(key, 1), campaignId, picture, text, revision, ad.link);
}
