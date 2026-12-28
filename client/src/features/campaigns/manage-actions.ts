"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { type ActionState, refused, requireSession, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";

export type ManageResult = { id: string } | { problem: string };

const failed = (state: ActionState): ManageResult => ({ problem: state.message ?? "Try again." });
const path = (id: string) => ({ params: { path: { campaign_id: id } } });

/** Renames a campaign at its present revision (FR-095). A name is not material, so an approval stays. */
export async function renameCampaign(id: string, name: string): Promise<ManageResult> {
  await requireSession();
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

/** A new draft with another campaign's brief. It starts without a plan, an approval or posts. */
export async function duplicateCampaign(id: string, name: string, key: string): Promise<ManageResult> {
  await requireSession();
  try {
    const client = await getAuthorizedApiClient();
    const { data: from, error } = await client.GET("/v1/campaigns/{campaign_id}", path(id));
    if (!from) return failed(refused(error, "The campaign could not be read."));
    const { objective, product_name, product_description, presentation_mode } = from;
    const made = await client.POST("/v1/campaigns", {
      headers: { "Idempotency-Key": /^[0-9a-f-]{36}$/i.test(key) ? key : randomUUID() },
      body: { name: name.trim(), objective, product_name, product_description, presentation_mode },
    });
    if (!made.data) return failed(refused(made.error, "The campaign could not be copied."));
    revalidatePath("/campaigns");
    revalidatePath("/desk");
    return { id: made.data.id };
  } catch {
    return failed(unavailable);
  }
}
