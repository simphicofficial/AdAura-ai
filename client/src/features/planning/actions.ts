"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toMinor } from "@/features/shared/format";
import { type ActionState, idempotencyKeyFrom, refused, requireSession, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCIES = new Set(["PKR", "INR", "BDT", "USD"]);

function snapshot(form: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string" && !key.startsWith("$")) values[key] = value;
  return values;
}

function day(form: FormData, name: string): string | null {
  const value = String(form.get(name) ?? "");
  return DAY.test(value) ? value : null;
}

/** Asks the planner for a draft (FR-025–028). Every hint is optional; one credit is held. */
export async function requestPlan(_previous: ActionState, form: FormData): Promise<ActionState> {
  await requireSession();
  const campaignId = String(form.get("campaign_id") ?? "");
  const [occasionId, occurrence] = String(form.get("occasion") ?? "").split("|");
  const currency = String(form.get("currency") ?? "");
  const kind = String(form.get("budget_kind") ?? "");
  const notes = String(form.get("notes") ?? "").trim();
  let jobId: string;
  try {
    const client = await getAuthorizedApiClient();
    const { data, error, response } = await client.POST("/v1/campaigns/{campaign_id}/plans", {
      params: { path: { campaign_id: campaignId } },
      headers: { "Idempotency-Key": idempotencyKeyFrom(form) },
      body: {
        occasion_id: occasionId || null,
        occurrence: occasionId ? occurrence || null : null,
        starts_on: day(form, "starts_on"),
        budget_minor: toMinor(form.get("budget")),
        budget_kind: kind === "daily" || kind === "lifetime" ? kind : null,
        currency: CURRENCIES.has(currency) ? (currency as "PKR") : null,
        notes: notes || null,
      },
    });
    if (error || !response.ok || !data) return { ...refused(error, "The plan could not be requested."), values: snapshot(form) };
    jobId = data.job_id;
  } catch {
    return { ...unavailable, values: snapshot(form) };
  }
  revalidatePath("/desk");
  revalidatePath("/campaigns");
  redirect(`/campaigns/${campaignId}?job=${jobId}`);
}

/** Saves an edited proposal as a new plan version, then opens the full plan for G1 (FR-029). */
export async function editPlan(_previous: ActionState, form: FormData): Promise<ActionState> {
  await requireSession();
  const campaignId = String(form.get("campaign_id") ?? "");
  const version = Number(form.get("version"));
  const currency = String(form.get("currency") ?? "PKR");
  const count = Math.min(Number(form.get("phase_count")) || 0, 12);
  const phases = Array.from({ length: count }, (_, i) => ({
    name: String(form.get(`phases.${i}.name`) ?? "").trim(),
    starts_on: day(form, `phases.${i}.starts_on`) ?? "",
    ends_on: day(form, `phases.${i}.ends_on`) ?? "",
    ads_per_week: Number(form.get(`phases.${i}.ads_per_week`)),
    allocation_minor: toMinor(form.get(`phases.${i}.allocation`)) ?? 0,
    focus: String(form.get(`phases.${i}.focus`) ?? "").trim(),
  }));
  const budget = toMinor(form.get("budget"));
  const kind = String(form.get("budget_kind")) === "daily" ? "daily" : "lifetime";
  const hashtags = String(form.get("hashtags") ?? "")
    .split(/[\s,]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`));
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PATCH("/v1/campaigns/{campaign_id}/plans/{version}", {
      params: { path: { campaign_id: campaignId, version } },
      body: {
        audience: String(form.get("audience") ?? "").trim(),
        key_message: String(form.get("key_message") ?? "").trim(),
        tone: String(form.get("tone") ?? "").trim(),
        starts_on: day(form, "starts_on"),
        ends_on: day(form, "ends_on"),
        budget: budget ? { amount_minor: budget, currency: currency as "PKR", kind } : null,
        phases,
        hashtags,
      },
    });
    if (error || !response.ok) return { ...refused(error, "The plan could not be saved."), values: snapshot(form) };
  } catch {
    return { ...unavailable, values: snapshot(form) };
  }
  revalidatePath(`/campaigns/${campaignId}`);
  redirect(`/campaigns/${campaignId}/plan`);
}

/** Approves or rejects the exact plan version and fingerprint that was shown (G1). */
export async function decidePlan(_previous: ActionState, form: FormData): Promise<ActionState> {
  await requireSession();
  const campaignId = String(form.get("campaign_id") ?? "");
  const decision = form.get("decision") === "approved" ? "approved" : "rejected";
  const feedback = String(form.get("feedback") ?? "").trim();
  // G1 always queues a job; the shared decision route answers null only for G2.
  let jobId: string | null;
  try {
    const client = await getAuthorizedApiClient();
    const { data, error, response } = await client.POST("/v1/campaigns/{campaign_id}/decisions", {
      params: { path: { campaign_id: campaignId } },
      headers: { "Idempotency-Key": idempotencyKeyFrom(form) },
      body: {
        gate: "g1",
        target_version: Number(form.get("target_version")),
        fingerprint: String(form.get("fingerprint") ?? ""),
        decision,
        feedback: feedback || null,
      },
    });
    if (error || !response.ok || !data) return { ...refused(error, "The decision could not be recorded."), values: snapshot(form) };
    jobId = data.job_id;
  } catch {
    return { ...unavailable, values: snapshot(form) };
  }
  revalidatePath(`/campaigns/${campaignId}`);
  revalidatePath("/desk");
  revalidatePath("/campaigns");
  redirect(
    decision === "approved"
      ? `/campaigns/${campaignId}?approved=1`
      : jobId
        ? `/campaigns/${campaignId}?job=${jobId}`
        : `/campaigns/${campaignId}`,
  );
}
