"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { briefWishes, planHints, planningWords } from "@/features/planning/hints";
import { isUuid } from "@/lib/uuid";
import { type ActionState, idempotencyKeyFrom, nextKeyAfter, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import type { CampaignDetail, PlanOut } from "@/features/shared/api-types";
import { campaignFields, storedBrief, wishFields, type CampaignField, type StoredBrief } from "./brief";

function typed(form: FormData): Record<string, string> {
  return Object.fromEntries(campaignFields.map((name) => [name, String(form.get(name) ?? "").trim()]));
}

/** The API names the amount `budget_minor`; the form's field is `budget`. */
function atTheirFields(refusal: ActionState): ActionState {
  const { budget_minor, ...others } = refusal.fieldErrors ?? {};
  return budget_minor ? { ...refusal, fieldErrors: { ...others, budget: budget_minor } } : refusal;
}

export type CreateState = ActionState & {
  /** Set once the draft is saved, when the plan asked for with it was refused. */
  campaignId?: string;
  nextPlanKey?: string;
};

const REQUIRED: CampaignField[] = ["name", "objective", "product_name", "presentation_mode"];

/** The browser accepts spaces alone; the API does not, in words not meant for customers. */
function missing(values: Record<string, string>, fields = REQUIRED): ActionState | null {
  const blank = fields.filter((name) => !values[name]);
  if (blank.length === 0) return null;
  const fieldErrors = Object.fromEntries(blank.map((name) => [name, "This field is required."]));
  return { status: "error", code: "required", message: "Check the highlighted fields and try again.", fieldErrors };
}

/** Asks for a campaign's plan with the planning fields of the form (FR-025–028). One credit is held. */
async function startPlan(campaignId: string, form: FormData, key: string): Promise<{ jobId: string } | { refusal: ActionState }> {
  const client = await getAuthorizedApiClient();
  const { data, error, response } = await client.POST("/v1/campaigns/{campaign_id}/plans", {
    params: { path: { campaign_id: campaignId } },
    headers: { "Idempotency-Key": key },
    body: planHints(form),
  });
  if (data && response.ok) return { jobId: data.job_id };
  const { code, message } = refused(error, "Try again.");
  const words: Record<string, string> = {
    idempotency_conflict: "You already asked for a plan with other details. Open your draft to see it.",
    not_plannable: "This plan is already approved. Change the product, objective or photo style to draft a new one.",
    invalid_input: "Check the dates and budget and try again.",
  };
  return { refusal: { status: "error", code, message: words[code ?? ""] ?? message, nextKey: nextKeyAfter(key, response.status, code) } };
}

/**
 * Asks again for a plan that waits for approval, with only its audience, dates or budget changed. The API
 * drafts a new version when the present one is turned down with notes (FR-030), for one credit.
 */
async function redraftPlan(campaignId: string, form: FormData, key: string): Promise<{ jobId: string } | { refusal: ActionState }> {
  const client = await getAuthorizedApiClient();
  const { data, error, response } = await client.POST("/v1/campaigns/{campaign_id}/decisions", {
    params: { path: { campaign_id: campaignId } },
    headers: { "Idempotency-Key": key },
    body: {
      gate: "g1",
      target_version: Number(form.get("plan_version")),
      fingerprint: String(form.get("plan_fingerprint") ?? ""),
      decision: "rejected",
      feedback: planningWords(form),
    },
  });
  if (data?.job_id && response.ok) return { jobId: data.job_id };
  const refusal = refused(error, "The plan could not be requested.");
  return { refusal: { ...refusal, nextKey: nextKeyAfter(key, response.status, refusal.code) } };
}

/**
 * Saves a new campaign from the brief (FR-024) and, when asked, requests its plan with the planning fields
 * (FR-025). A refused plan keeps the saved draft, and the next try asks only for the plan. Every error
 * carries the keys for the next try, so a repeat after a lost answer cannot save or charge twice.
 */
export async function createCampaign(_previous: CreateState, form: FormData): Promise<CreateState> {
  const values = typed(form);
  const keys = { nextKey: idempotencyKeyFrom(form), nextPlanKey: idempotencyKeyFrom(form, "plan_idempotency_key") };
  const carried = String(form.get("campaign_id") ?? "");
  let id = isUuid(carried) ? carried : null;
  if (!(await signedIn())) return { ...sessionMissing, campaignId: id ?? undefined, ...keys };
  let jobId: string | null = null;
  if (!id) {
    const problem = missing(values);
    if (problem) return { ...problem, ...keys };
  }
  try {
    const client = await getAuthorizedApiClient();
    if (!id) {
      const { data, error, response } = await client.POST("/v1/campaigns", {
        headers: { "Idempotency-Key": keys.nextKey },
        body: {
          name: values.name,
          objective: values.objective as never,
          product_name: values.product_name,
          product_description: values.product_description || null,
          presentation_mode: values.presentation_mode as never,
          ...briefWishes(form),
        },
      });
      if (error || !response.ok || !data) {
        const refusal = atTheirFields(refused(error, "The campaign could not be created."));
        if (refusal.code === "idempotency_conflict") {
          refusal.message = "You already saved a campaign from this form. Look for it in Campaigns, or save again to create another.";
        }
        return { ...refusal, ...keys, nextKey: nextKeyAfter(keys.nextKey, response.status, refusal.code) };
      }
      id = data.id;
      revalidatePath("/desk");
      revalidatePath("/campaigns");
    }
    if (form.get("intent") === "plan") {
      const plan = await startPlan(id, form, keys.nextPlanKey);
      if ("refusal" in plan) return { ...plan.refusal, campaignId: id, ...keys, nextPlanKey: plan.refusal.nextKey };
      jobId = plan.jobId;
    }
  } catch {
    return { ...unavailable, campaignId: id ?? undefined, ...keys };
  }
  redirect(`/campaigns/${id}${jobId ? `?job=${jobId}` : ""}`);
}

/** Refusals that mean the page is out of date: it is read again so that it shows where the campaign is now. */
const MOVED_ON = new Set(["plan_in_progress", "generation_in_progress", "not_editable", "not_plannable", "idempotency_conflict"]);

export type BriefState = ActionState & {
  /** What the campaign holds after this save, so that the next one carries the right revision. */
  saved?: StoredBrief;
  /** The details were saved, or had not changed, but the plan asked for with them was refused. */
  planRefused?: boolean;
};

/**
 * Saves the details of an existing campaign (FR-095) and, when asked, requests its plan (FR-025). Only
 * fields that differ from what the page showed are sent, with the revision it showed, so a change made
 * elsewhere is never overwritten. If the campaign already holds exactly these values, for example after an
 * earlier save whose answer was lost, there is nothing to overwrite and it counts as saved. A refused plan keeps the saved details, and `nextKey` makes a repeat safe.
 */
export async function saveBrief(_previous: BriefState, form: FormData): Promise<BriefState> {
  const campaignId = String(form.get("campaign_id") ?? "");
  const nextKey = idempotencyKeyFrom(form);
  if (!(await signedIn())) return { ...sessionMissing, nextKey };
  const values = typed(form);
  // A field that cannot change now is disabled, and so is not in the form.
  const changed = campaignFields.filter((name) => form.has(name) && values[name] !== String(form.get(`original_${name}`) ?? "").trim());
  // The audience, dates and budget are one answer: when any of them changed, all are saved, so that the
  // campaign never mixes them with older ones.
  const wish = (name: string) => String(form.get(name) ?? "").trim();
  const replanned = form.has("days") && wishFields.some((name) => wish(name) !== wish(`original_${name}`));
  const problem = missing(values, REQUIRED.filter((name) => form.has(name)));
  if (problem) return { ...problem, nextKey };
  let saved: StoredBrief | undefined;
  let jobId: string;
  const path = { campaign_id: campaignId };
  try {
    if (changed.length > 0 || replanned) {
      const client = await getAuthorizedApiClient();
      const { data, error, response } = await client.PATCH("/v1/campaigns/{campaign_id}", {
        params: { path },
        body: { ...Object.fromEntries(changed.map((name) => [name, values[name]])), ...(replanned ? briefWishes(form) : {}), expected_revision: Number(form.get("expected_revision")) } as never,
      });
      if (data && response.ok) {
        saved = storedBrief(data);
      } else {
        const refusal = atTheirFields(refused(error, "The campaign could not be saved."));
        const current = refusal.code === "stale_revision" ? (await client.GET("/v1/campaigns/{campaign_id}", { params: { path } })).data : undefined;
        const now = current && storedBrief(current);
        if (!now || changed.some((name) => now.values[name] !== values[name]) || (replanned && wishFields.some((name) => now.wishes[name] !== wish(name)))) {
          if (MOVED_ON.has(refusal.code ?? "")) revalidatePath(`/campaigns/${campaignId}`);
          return { ...refusal, nextKey };
        }
        saved = now;
      }
      revalidatePath(`/campaigns/${campaignId}`);
      revalidatePath("/desk");
      revalidatePath("/campaigns");
    }
    if (form.get("intent") !== "plan") return { status: "saved", saved, nextKey };
    // A changed detail withdraws the plan, so a new one is started. Otherwise the waiting plan is redrafted.
    const plan = await (form.get("plan_stage") === "plan_review" && changed.every((name) => name === "name") ? redraftPlan : startPlan)(campaignId, form, nextKey);
    if ("refusal" in plan) {
      const { code } = plan.refusal;
      if (MOVED_ON.has(code ?? "")) revalidatePath(`/campaigns/${campaignId}`);
      if (code === "idempotency_conflict") {
        // The first request got through although its answer was lost.
        return { ...plan.refusal, saved, message: "You already asked for a plan, so the new dates and budget were not used." };
      }
      return { ...plan.refusal, saved, planRefused: true };
    }
    jobId = plan.jobId;
  } catch {
    return { ...unavailable, saved, nextKey, planRefused: Boolean(saved) };
  }
  revalidatePath("/desk");
  revalidatePath("/campaigns");
  redirect(`/campaigns/${campaignId}?job=${jobId}`);
}

export type CampaignDetails =
  | { state: "ok"; campaign: CampaignDetail; plan: PlanOut | null; planUnread: boolean }
  | { state: "not_found" }
  | { state: "failed" };

/** A campaign and its newest plan, for the list's details panel (FR-093). A failed read is not "not found". */
export async function readCampaignDetails(id: string): Promise<CampaignDetails> {
  if (!(await signedIn())) return { state: "failed" };
  // The id comes from the address.
  if (!isUuid(id)) return { state: "not_found" };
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
