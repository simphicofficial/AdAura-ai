"use server";

import { command, type CommandResult } from "./command";

/** Uses a model in the campaign, or none. The campaign revision guards against a teammate's change. */
export async function chooseModel(key: string, campaignId: string, modelId: string | null, revision: number): Promise<CommandResult> {
  return command(campaignId, key, "The model could not be chosen.", (client) =>
    client.PUT("/v1/campaigns/{campaign_id}/model", { params: { path: { campaign_id: campaignId } }, body: { model_id: modelId, expected_revision: revision } }),
  );
}

export type NewModel = { name: string; appearance: string; pose: string; direction: string; rateVersion: number };

/** Paid: charged only when the model's picture is stored. */
export async function createModel(key: string, campaignId: string, model: NewModel): Promise<CommandResult> {
  return command(campaignId, key, "The model could not be created.", (client, headers) =>
    client.POST("/v1/models/generate", {
      headers,
      body: { display_name: model.name, appearance: model.appearance || null, pose: model.pose, direction: model.direction, rate_version: model.rateVersion },
    }),
  );
}

/** Makes a model of a checked photo. `statementVersion` names the exact consent text the member confirmed. */
export async function addPhotoModel(
  key: string,
  campaignId: string,
  photo: { assetId: string; name: string; confirmed: boolean; statementVersion: string },
): Promise<CommandResult> {
  return command(campaignId, key, "The model could not be added.", (client, headers) =>
    client.POST("/v1/models/upload", {
      headers,
      body: { asset_id: photo.assetId, display_name: photo.name, consent: { confirmed: photo.confirmed, statement_version: photo.statementVersion } },
    }),
  );
}

export async function archiveModel(key: string, campaignId: string, modelId: string, revision: number): Promise<CommandResult> {
  return command(campaignId, key, "The model could not be removed.", (client, headers) =>
    client.POST("/v1/models/{model_id}/archive", { params: { path: { model_id: modelId } }, headers, body: { expected_revision: revision } }),
  );
}

/** Paid: asks for a fitting of the main photo on the chosen model. */
export async function requestFitting(key: string, campaignId: string, rateVersion: number): Promise<CommandResult> {
  return command(campaignId, key, "The fitting could not be started.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/fittings", { params: { path: { campaign_id: campaignId } }, headers, body: { rate_version: rateVersion } }),
  );
}

export async function decideFitting(key: string, campaignId: string, fittingId: string, decision: "accepted" | "rejected", revision: number): Promise<CommandResult> {
  return command(campaignId, key, "Your decision could not be saved.", (client, headers) =>
    client.POST("/v1/campaigns/{campaign_id}/fittings/{fitting_id}/decision", {
      params: { path: { campaign_id: campaignId, fitting_id: fittingId } },
      headers,
      body: { decision, expected_revision: revision },
    }),
  );
}
