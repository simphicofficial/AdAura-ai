"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PlanOut } from "@/features/shared/api-types";
import { DEFAULT_CURRENCY, toMinor } from "@/features/shared/format";
import { formValues } from "@/features/shared/sending";
import { type ActionState, idempotencyKeyFrom, nextKeyAfter, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import { formDay } from "./hints";

/** Whether a stored plan already holds an edit. The API stores each hashtag once, whatever its case. */
function holds(brief: PlanOut["brief"], edit: Record<string, unknown> & { hashtags: string[] }): boolean {
  const tags = (list: string[]) => [...new Set(list.map((tag) => tag.toLowerCase()))];
  const { phases, budget } = brief;
  const stored = {
    audience: brief.audience,
    key_message: brief.key_message,
    tone: brief.tone,
    starts_on: brief.starts_on,
    ends_on: brief.ends_on,
    budget: { amount_minor: budget.amount_minor, currency: budget.currency, kind: budget.kind },
    phases: phases.map((p) => ({ name: p.name, starts_on: p.starts_on, ends_on: p.ends_on, ads_per_week: p.ads_per_week, allocation_minor: p.allocation_minor, focus: p.focus ?? "" })),
    hashtags: tags(brief.hashtags),
  };
  return JSON.stringify(stored) === JSON.stringify({ ...edit, hashtags: tags(edit.hashtags) });
}

/**
 * Saves an edited proposal as a new plan version, then opens the full plan for G1 (FR-029). If the newest
 * plan already holds this edit, for example after a save whose answer was lost, it counts as saved.
 */
export async function editPlan(_previous: ActionState, form: FormData): Promise<ActionState> {
  if (!(await signedIn())) return sessionMissing;
  const campaignId = String(form.get("campaign_id") ?? "");
  const version = Number(form.get("version"));
  const currency = String(form.get("currency") ?? DEFAULT_CURRENCY);
  const count = Math.min(Number(form.get("phase_count")) || 0, 12);
  const phases = Array.from({ length: count }, (_, i) => ({
    name: String(form.get(`phases.${i}.name`) ?? "").trim(),
    starts_on: formDay(form, `phases.${i}.starts_on`) ?? "",
    ends_on: formDay(form, `phases.${i}.ends_on`) ?? "",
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
  const edit = {
    audience: String(form.get("audience") ?? "").trim(),
    key_message: String(form.get("key_message") ?? "").trim(),
    tone: String(form.get("tone") ?? "").trim(),
    starts_on: formDay(form, "starts_on"),
    ends_on: formDay(form, "ends_on"),
    budget: budget ? { amount_minor: budget, currency: currency as "USD", kind: kind as "daily" | "lifetime" } : null,
    phases,
    hashtags,
  };
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PATCH("/v1/campaigns/{campaign_id}/plans/{version}", {
      params: { path: { campaign_id: campaignId, version } },
      body: edit,
    });
    if (error || !response.ok) {
      const refusal = refused(error, "The plan could not be saved.");
      if (refusal.code !== "stale_version") return refusal;
      const path = { campaign_id: campaignId };
      const newest = (await client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path } })).data?.versions[0];
      const current = newest && (await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { ...path, version: newest.version } } })).data;
      if (!current || !holds(current.brief, edit)) {
        return { ...refusal, message: "Someone else changed this plan while you had it open. Your changes are not saved." };
      }
    }
  } catch {
    return unavailable;
  }
  revalidatePath(`/campaigns/${campaignId}`);
  redirect(`/campaigns/${campaignId}/plan`);
}

const DECISION_WORDS: Record<string, string> = {
  idempotency_in_progress: "Your answer is still being recorded. Try again in a moment.",
  idempotency_conflict: "Your first request already got through, so these notes were not used.",
};

/**
 * Approves or rejects the exact plan version and fingerprint that was shown (G1). Every error carries the
 * key for the next try, so that a repeat after a lost answer cannot decide or charge twice.
 */
export async function decidePlan(_previous: ActionState, form: FormData): Promise<ActionState> {
  const campaignId = String(form.get("campaign_id") ?? "");
  const decision = form.get("decision") === "approved" ? "approved" : "rejected";
  const feedback = String(form.get("feedback") ?? "").trim();
  const key = idempotencyKeyFrom(form);
  const values = formValues(form);
  if (!(await signedIn())) return { ...sessionMissing, values, nextKey: key };
  // G1 always queues a job; the shared decision route answers null only for G2.
  let jobId: string | null;
  try {
    const client = await getAuthorizedApiClient();
    const { data, error, response } = await client.POST("/v1/campaigns/{campaign_id}/decisions", {
      params: { path: { campaign_id: campaignId } },
      headers: { "Idempotency-Key": key },
      body: {
        gate: "g1",
        target_version: Number(form.get("target_version")),
        fingerprint: String(form.get("fingerprint") ?? ""),
        decision,
        feedback: feedback || null,
      },
    });
    if (error || !response.ok || !data) {
      const refusal = refused(error, "The decision could not be recorded.");
      const message = DECISION_WORDS[refusal.code ?? ""] ?? refusal.message;
      return { ...refusal, message, values, nextKey: nextKeyAfter(key, response.status, refusal.code) };
    }
    jobId = data.job_id;
  } catch {
    return { ...unavailable, values, nextKey: key };
  }
  revalidatePath(`/campaigns/${campaignId}`);
  revalidatePath("/desk");
  revalidatePath("/campaigns");
  redirect(
    decision === "approved"
      ? `/campaigns/${campaignId}/products`
      : jobId
        ? `/campaigns/${campaignId}?job=${jobId}`
        : `/campaigns/${campaignId}`,
  );
}
