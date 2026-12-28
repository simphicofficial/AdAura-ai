"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { planHints } from "@/features/planning/hints";
import { type ActionState, idempotencyKeyFrom, refused, requireSession, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import type { CampaignDetail, PlanOut } from "@/features/shared/api-types";

const CAMPAIGN_FIELDS = ["name", "objective", "product_name", "product_description", "presentation_mode"] as const;
type CampaignField = (typeof CAMPAIGN_FIELDS)[number];

function typed(form: FormData): Record<string, string> {
  return Object.fromEntries(CAMPAIGN_FIELDS.map((name) => [name, String(form.get(name) ?? "").trim()]));
}

export type CreateState = ActionState & {
  /** Set once the draft is saved, when the plan asked for with it was refused. */
  campaignId?: string;
  nextPlanKey?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Saves a new campaign from the brief (FR-024) and, when asked, requests its plan with the planning fields
 * (FR-025). One key per rendered form makes a repeat harmless. A refused plan keeps the saved draft, and the
 * next try asks only for the plan.
 */
export async function createCampaign(_previous: CreateState, form: FormData): Promise<CreateState> {
  await requireSession();
  const values = typed(form);
  const carried = String(form.get("campaign_id") ?? "");
  let id = UUID.test(carried) ? carried : null;
  let jobId: string | null = null;
  try {
    const client = await getAuthorizedApiClient();
    if (!id) {
      const { data, error, response } = await client.POST("/v1/campaigns", {
        headers: { "Idempotency-Key": idempotencyKeyFrom(form) },
        body: {
          name: values.name,
          objective: values.objective as never,
          product_name: values.product_name,
          product_description: values.product_description || null,
          presentation_mode: values.presentation_mode as never,
        },
      });
      if (error || !response.ok || !data) return { ...refused(error, "The campaign could not be created."), values };
      id = data.id;
      revalidatePath("/desk");
      revalidatePath("/campaigns");
    }
    if (form.get("intent") === "plan") {
      const { data, error, response } = await client.POST("/v1/campaigns/{campaign_id}/plans", {
        params: { path: { campaign_id: id } },
        headers: { "Idempotency-Key": idempotencyKeyFrom(form, "plan_idempotency_key") },
        body: planHints(form),
      });
      if (error || !response.ok || !data) {
        const refusal = refused(error, "The plan could not be requested.");
        return { status: "error", code: refusal.code, message: refusal.message, campaignId: id, nextPlanKey: refusal.nextKey };
      }
      jobId = data.job_id;
    }
  } catch {
    return { ...unavailable, values, campaignId: id ?? undefined };
  }
  // An occasion chosen but not yet planned for travels on to the brief, where the plan is requested.
  const occasion = String(form.get("occasion") ?? "");
  const query = jobId ? `?job=${jobId}` : occasion ? `?occasion=${encodeURIComponent(occasion)}` : "";
  redirect(`/campaigns/${id}${query}`);
}

/**
 * Changes the campaign's own fields (FR-095). Only fields that differ from what the page
 * showed are sent, with the revision it showed.
 */
export async function updateCampaign(_previous: ActionState, form: FormData): Promise<ActionState> {
  await requireSession();
  const campaignId = String(form.get("campaign_id") ?? "");
  const expectedRevision = Number(form.get("expected_revision"));
  const values = typed(form);
  const body: Partial<Record<CampaignField, string | null>> = {};
  for (const name of CAMPAIGN_FIELDS) {
    if (!form.has(name)) continue;
    if (values[name] !== String(form.get(`original_${name}`) ?? "")) body[name] = values[name] || (name === "product_description" ? "" : null);
  }
  if (Object.keys(body).length === 0) return { status: "saved", values };
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PATCH("/v1/campaigns/{campaign_id}", {
      params: { path: { campaign_id: campaignId } },
      body: { ...body, expected_revision: expectedRevision } as never,
    });
    if (error || !response.ok) return { ...refused(error, "The campaign could not be saved."), values };
  } catch {
    return { ...unavailable, values };
  }
  revalidatePath(`/campaigns/${campaignId}`);
  revalidatePath("/desk");
  revalidatePath("/campaigns");
  return { status: "saved" };
}

export type CampaignDetails =
  | { state: "ok"; campaign: CampaignDetail; plan: PlanOut | null; planUnread: boolean }
  | { state: "not_found" }
  | { state: "failed" };

/** A campaign and its newest plan, for the list's details panel (FR-093). A failed read is not "not found". */
export async function readCampaignDetails(id: string): Promise<CampaignDetails> {
  await requireSession();
  // The id comes from the address.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { state: "not_found" };
  try {
    const client = await getAuthorizedApiClient();
    const [selected, plans] = await Promise.all([
      client.GET("/v1/campaigns/{campaign_id}", { params: { path: { campaign_id: id } } }),
      client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path: { campaign_id: id } } }),
    ]);
    if (!selected.data) return { state: selected.response.status === 404 ? "not_found" : "failed" };
    const newest = plans.data?.versions[0];
    const plan = newest
      ? await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { campaign_id: id, version: newest.version } } })
      : null;
    return { state: "ok", campaign: selected.data, plan: plan?.data ?? null, planUnread: !plans.data || (plan !== null && !plan.data) };
  } catch {
    return { state: "failed" };
  }
}
