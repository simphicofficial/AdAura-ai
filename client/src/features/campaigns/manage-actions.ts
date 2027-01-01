"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { type ActionState, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import type { components } from "@/server/api-schema";

export type ManageResult = { id: string } | { problem: string };

const failed = (state: ActionState): { problem: string } => ({ problem: state.message ?? "Try again." });
const path = (id: string) => ({ params: { path: { campaign_id: id } } });

/** Renames a campaign at its present revision (FR-095). A name is not material, so an approval stays. */
export async function renameCampaign(id: string, name: string): Promise<ManageResult> {
  if (!(await signedIn())) return failed(sessionMissing);
  try {
    const client = await getAuthorizedApiClient();
    const now = await client.GET("/v1/campaigns/{campaign_id}", path(id));
    if (!now.data) return failed(refused(now.error, "The campaign could not be read."));
    const { data, error } = await client.PATCH("/v1/campaigns/{campaign_id}", { ...path(id), body: { name: name.trim(), expected_revision: now.data.revision } });
    if (!data) return failed(refused(error, "The campaign could not be renamed."));
  } catch {
    return failed(unavailable);
  }
  revalidatePath(`/campaigns/${id}`, "layout");
  revalidatePath("/campaigns");
  revalidatePath("/desk");
  return { id };
}

/** A new draft with another campaign's brief, without its start date. It starts without a plan, an approval or posts. */
export async function duplicateCampaign(id: string, name: string, key: string): Promise<ManageResult> {
  if (!(await signedIn())) return failed(sessionMissing);
  try {
    const client = await getAuthorizedApiClient();
    const { data: from, error } = await client.GET("/v1/campaigns/{campaign_id}", path(id));
    if (!from) return failed(refused(error, "The campaign could not be read."));
    const { objective, product_name, product_description, presentation_mode, audience, days, budget_minor, budget_kind, currency } = from;
    const made = await client.POST("/v1/campaigns", {
      headers: { "Idempotency-Key": /^[0-9a-f-]{36}$/i.test(key) ? key : randomUUID() },
      body: { name: name.trim(), objective, product_name, product_description, presentation_mode, audience, days, budget_minor, budget_kind, currency },
    });
    if (!made.data) return failed(refused(made.error, "The campaign could not be copied."));
    revalidatePath("/campaigns");
    revalidatePath("/desk");
    return { id: made.data.id };
  } catch {
    return failed(unavailable);
  }
}

export type DeletionRead = components["schemas"]["DeletionOut"] | { problem: string };

/** What deleting the campaign would do now, to show before the member decides (D66). */
export async function readDeletion(id: string): Promise<DeletionRead> {
  if (!(await signedIn())) return failed(sessionMissing);
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.GET("/v1/campaigns/{campaign_id}/deletion", path(id));
    return data ?? failed(refused(error, "The campaign could not be read."));
  } catch {
    return failed(unavailable);
  }
}

/**
 * Deletes a campaign for the whole business. A campaign that is gone already counts as deleted: an earlier
 * answer may have been lost. Nothing is revalidated here, because that would render this campaign's own page
 * once more, which no longer exists. The dialog opens the list with `openFresh` instead.
 */
export async function deleteCampaign(id: string, revision: number): Promise<ManageResult> {
  if (!(await signedIn())) return failed(sessionMissing);
  try {
    const client = await getAuthorizedApiClient();
    const { response, error } = await client.DELETE("/v1/campaigns/{campaign_id}", { params: { path: { campaign_id: id }, query: { expected_revision: revision } } });
    return response.ok || response.status === 404 ? { id } : failed(refused(error, "The campaign could not be deleted."));
  } catch {
    return failed(unavailable);
  }
}
