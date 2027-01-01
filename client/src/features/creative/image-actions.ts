"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, newIdempotencyKey, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";

/** Where the browser sends the file. The link works once, for ten minutes. */
type UploadTicket = { assetId: string; url: string; headers: Record<string, string> };
type Refusal = { error: string };
export type UploadKind = "product" | "model_photo";
export type ImageCheck = { id: string; status: "pending" | "ready" | "rejected"; message: string | null };

const NOT_STARTED = "The upload could not be started. Try again.";
const reason = (state: ActionState): Refusal => ({ error: state.message ?? NOT_STARTED });

/** Asks for an upload link (FR-040). The file itself never passes through this server. */
export async function startUpload(contentType: string, byteSize: number, kind: UploadKind = "product"): Promise<UploadTicket | Refusal> {
  if (!(await signedIn())) return reason(sessionMissing);
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.POST("/v1/assets/upload-intents", {
      headers: { "Idempotency-Key": newIdempotencyKey() },
      body: { content_type: contentType, byte_size: byteSize, kind: kind === "model_photo" ? kind : "product" },
    });
    if (!data) return reason(refused(error, NOT_STARTED));
    return { assetId: data.asset.id, url: data.upload.url, headers: data.upload.headers };
  } catch {
    return reason(unavailable);
  }
}

/** Says the file was sent, which queues its background check. */
export async function finishUpload(assetId: string): Promise<Refusal | null> {
  if (!(await signedIn())) return reason(sessionMissing);
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.POST("/v1/assets/{asset_id}/complete", {
      params: { path: { asset_id: assetId } },
      headers: { "Idempotency-Key": newIdempotencyKey() },
    });
    return data ? null : reason(refused(error, "The image could not be checked. Try again."));
  } catch {
    return reason(unavailable);
  }
}

/** The newest uploads' checks, in one request however many are waiting. Null when unreadable. */
export async function readImageChecks(kind: UploadKind = "product"): Promise<ImageCheck[] | null> {
  if (!(await signedIn())) return null;
  try {
    const client = await getAuthorizedApiClient();
    const { data } = await client.GET("/v1/assets", { params: { query: { kind: kind === "model_photo" ? kind : "product", limit: 50 } } });
    return data ? data.assets.map(({ id, status, rejection_message }) => ({ id, status, message: rejection_message })) : null;
  } catch {
    return null;
  }
}

/** Replaces the campaign's images in the order given. A stale revision is refused, never overwritten. */
export async function saveProductImages(
  campaignId: string,
  input: { assetIds: string[]; mainId: string; revision: number },
): Promise<ActionState> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.PUT("/v1/campaigns/{campaign_id}/creative-input", {
      params: { path: { campaign_id: campaignId } },
      body: { asset_ids: input.assetIds, primary_asset_id: input.mainId, expected_revision: input.revision },
    });
    if (!data) return refused(error, "The images could not be saved.");
  } catch {
    return unavailable;
  }
  revalidatePath(`/campaigns/${campaignId}`, "layout");
  return { status: "saved" };
}
