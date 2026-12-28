"use server";

import type { WorkStatus } from "@/features/shared/job-actions";
import { requireSession } from "@/server/actions";
import { setMark } from "./ad-words";
import { command, type CommandResult } from "./command";
import { read } from "./load-creative";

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

/** Chooses the picture and text of the ad. Choosing others withdraws a standing approval. */
export async function chooseAd(key: string, campaignId: string, pictureVersion: string, textVersion: string, revision: number): Promise<CommandResult> {
  return command(campaignId, key, "Your choice could not be saved.", (client, headers) =>
    client.PUT("/v1/campaigns/{campaign_id}/selection", {
      params: { path: { campaign_id: campaignId } },
      headers,
      body: { visual_version_id: pictureVersion, copy_version_id: textVersion, expected_revision: revision },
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
  await requireSession();
  const { data, failure } = await read((client) => client.GET("/v1/campaigns/{campaign_id}/generations/{set_id}", { params: { path: { campaign_id: campaignId, set_id: setId } } }));
  if (failure) return failure.status < 500 && failure.status !== 429 ? "done" : null;
  return setMark(data) === mark ? "running" : "done";
}
