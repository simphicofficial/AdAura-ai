"use server";

import type { AdTextOut } from "@/features/shared/api-types";
import type { WorkStatus } from "@/features/shared/job-actions";
import { signedIn } from "@/server/actions";
import { choiceMark, setMark } from "./ad-words";
import { command, type CommandResult } from "./command";
import { pictureLinks, read } from "./load-creative";

/** Paid: asks for a set of pictures and texts. The quote token refuses a price the member did not see. */
export async function makeAds(key: string, campaignId: string, wanted: { visuals: number; tones: string[]; scene: string; token: string; revision: number }): Promise<CommandResult> {
  return command(campaignId, key, "Your ads could not be started.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations", {
      params: { path: { campaign_id: campaignId } },
      headers,
      body: { target_visuals: wanted.visuals, tones: wanted.tones, scene: wanted.scene || null, quote_token: wanted.token, expected_revision: wanted.revision },
    }),
  );
}

/** Paid: makes only what a set could not deliver. */
export async function makeMissing(key: string, campaignId: string, setId: string, token: string, revision: number): Promise<CommandResult> {
  return command(campaignId, key, "The missing parts could not be started.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations/{set_id}/retry-missing", {
      params: { path: { campaign_id: campaignId, set_id: setId } },
      headers,
      body: { quote_token: token, expected_revision: revision },
    }),
  );
}

/** Chooses the picture and text of the ad and, when it is given, the page its button opens. Choosing others withdraws a standing approval. */
export async function chooseAd(key: string, campaignId: string, pictureVersion: string, textVersion: string, revision: number, link?: string): Promise<CommandResult> {
  return command(campaignId, key, "Your choice could not be saved.", (client, headers) =>
    client.PUT("/v1/campaigns/{campaign_id}/selection", {
      params: { path: { campaign_id: campaignId } },
      headers,
      body: { visual_version_id: pictureVersion, copy_version_id: textVersion, destination_url: link, expected_revision: revision },
    }),
  );
}

/** Follows or declines the one improvement a review recommends. Following it is paid. */
export async function decideAdvice(key: string, campaignId: string, reviewId: string, decision: "accepted" | "rejected", rateVersion: number | null): Promise<CommandResult> {
  return command(campaignId, key, "Your decision could not be saved.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/reviews/{review_id}/recommendation", {
      params: { path: { campaign_id: campaignId, review_id: reviewId } },
      headers,
      body: { decision, rate_version: rateVersion },
    }),
  );
}

export async function reviewAgain(key: string, campaignId: string, versionId: string): Promise<CommandResult> {
  return command(campaignId, key, "The review could not be started.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/reviews", { params: { path: { campaign_id: campaignId } }, headers, body: { version_id: versionId } }),
  );
}

/** Where the work on a set stands: "done" once it has something the screen does not show yet. */
export async function readAds(campaignId: string, setId: string, mark: string): Promise<WorkStatus | null> {
  if (!(await signedIn())) return null;
  const { data, failure } = await read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/{set_id}", { params: { path: { campaign_id: campaignId, set_id: setId } } }));
  if (failure) return failure.status < 500 && failure.status !== 429 ? "done" : null;
  return setMark(data) === mark ? "running" : "done";
}

export type Item = { campaignId: string; setId: string; itemId: string; version: number };
const itemPath = ({ campaignId, setId, itemId }: Item) => ({ path: { campaign_id: campaignId, set_id: setId, item_id: itemId } });

/** Paid: a new picture, or a rewritten text, in another tone or with what the member wants it to say. */
export async function makeAgain(key: string, item: Item, rateVersion: number, wanted: { tone?: string; guidance?: string } = {}): Promise<CommandResult> {
  return command(item.campaignId, key, "The new version could not be started.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/regenerate", {
      params: itemPath(item),
      headers,
      body: { expected_version: item.version, rate_version: rateVersion, ...wanted },
    }),
  );
}

/** Paid: changes a picture as the member describes. */
export async function editWithWords(key: string, item: Item, instruction: string, rateVersion: number): Promise<CommandResult> {
  return command(item.campaignId, key, "The change could not be started.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/instruct", {
      params: itemPath(item),
      headers,
      body: { expected_version: item.version, instruction, rate_version: rateVersion },
    }),
  );
}

export async function cropPicture(key: string, item: Item, crop: { aspect: string; x: number; y: number }): Promise<CommandResult> {
  return command(item.campaignId, key, "The picture could not be cropped.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/crop", {
      params: itemPath(item),
      headers,
      body: { expected_version: item.version, aspect: crop.aspect, focus_x: crop.x, focus_y: crop.y },
    }),
  );
}

export async function addPictureText(key: string, item: Item, overlay: { kind: string; percent?: number | null; text?: string | null; spot?: string }): Promise<CommandResult> {
  return command(item.campaignId, key, "The text could not be added.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/overlays", {
      params: itemPath(item),
      headers,
      body: { expected_version: item.version, ...overlay },
    }),
  );
}

/** Shows an earlier version again, as a new version. */
export async function restoreVersion(key: string, item: Item, versionId: string): Promise<CommandResult> {
  return command(item.campaignId, key, "The version could not be restored.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/restore", {
      params: itemPath(item),
      headers,
      body: { expected_version: item.version, version_id: versionId },
    }),
  );
}

export type HistoryVersion = { id: string; number: number; what: string; at: string; shown: boolean; src: string | null; square: boolean; copy: AdTextOut | null };

const origins: Record<string, string> = {
  generated: "Made with the set",
  regenerated: "Made again",
  instructed: "Edited with words",
  recommendation: "AdAura's advice applied",
  cropped: "Cropped",
  overlay: "Text added",
  restored: "Restored",
  edited: "Edited by hand",
};

/** Every version of one picture or text, newest first, read when the member opens the history. */
export async function readHistory(item: Omit<Item, "version">): Promise<HistoryVersion[] | null> {
  if (!(await signedIn())) return null;
  const { data } = await read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/history", { params: itemPath({ ...item, version: 0 }) }));
  if (!data) return null;
  const links = await pictureLinks(data.versions.map((entry) => entry.version.asset_id));
  return data.versions.map(({ version, shown }) => ({
    id: version.id,
    number: version.number,
    what: origins[version.origin] ?? "Changed",
    at: version.created_at,
    shown,
    src: links[version.asset_id ?? ""] ?? null,
    square: version.aspect === "1:1",
    copy: version.copy_text,
  }));
}

export type TextEdit = { headline: string; primary_text: string; description: string; hashtags: string[]; cta: string };

/** Free: stores the member's own words as a new version of the text. */
export async function editText(key: string, item: Item, text: TextEdit): Promise<CommandResult> {
  return command(item.campaignId, key, "The text could not be saved.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/edit", {
      params: itemPath(item),
      headers,
      body: { expected_version: item.version, ...text },
    }),
  );
}

/** G2: approves or returns exactly the content the member saw. It starts no publishing. */
export async function decideAd(key: string, campaignId: string, seen: { decision: "approved" | "rejected"; fingerprint: string; revision: number; feedback: string | null }): Promise<CommandResult> {
  return command(campaignId, key, "Your decision could not be saved.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/decisions", {
      params: { path: { campaign_id: campaignId } },
      headers,
      body: { gate: "g2", target_version: seen.revision, fingerprint: seen.fingerprint, decision: seen.decision, feedback: seen.feedback },
    }),
  );
}

/** "done" once the chosen ad stands differently from what the review screen shows. */
export async function readChoice(campaignId: string, mark: string): Promise<WorkStatus | null> {
  if (!(await signedIn())) return null;
  const { data, failure } = await read((client) => client.GET("/v1/campaigns/{campaign_id}/selection", { params: { path: { campaign_id: campaignId } } }));
  if (failure) return failure.status < 500 && failure.status !== 429 ? "done" : null;
  return choiceMark(data) === mark ? "running" : "done";
}
