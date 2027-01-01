"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, idempotencyKeyFrom, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REGIONS = new Set(["PK", "IN", "BD"]);

function values(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string" && !key.startsWith("$")) out[key] = value;
  return out;
}

function done(): ActionState {
  revalidatePath("/occasions");
  revalidatePath("/organization");
  revalidatePath("/desk");
  return { status: "saved" };
}

/** Adds an occasion owned by this business (FR-035). */
export async function addOccasion(_previous: ActionState, form: FormData): Promise<ActionState> {
  const nextKey = idempotencyKeyFrom(form);
  const kept = { values: values(form), nextKey };
  if (!(await signedIn())) return { ...sessionMissing, ...kept };
  const endsOn = String(form.get("ends_on") ?? "");
  const region = String(form.get("region") ?? "");
  const hashtags = String(form.get("hashtags") ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
    .slice(0, 5);
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.POST("/v1/occasions", {
      headers: { "Idempotency-Key": nextKey },
      body: {
        name: String(form.get("name") ?? "").trim(),
        starts_on: String(form.get("starts_on") ?? ""),
        ends_on: DAY.test(endsOn) ? endsOn : null,
        region: REGIONS.has(region) ? (region as "PK") : null,
        hashtags,
        lead_days: Number(form.get("lead_days")) || 14,
        note: String(form.get("note") ?? "").trim() || null,
      },
    });
    if (error || !response.ok) return { ...refused(error, "The occasion could not be added."), values: kept.values };
  } catch {
    return { ...unavailable, ...kept };
  }
  return done();
}

/** Removes a custom occasion. Catalog occasions cannot be removed. */
export async function removeOccasion(_previous: ActionState, form: FormData): Promise<ActionState> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.DELETE("/v1/occasions/{occasion_id}", {
      params: { path: { occasion_id: String(form.get("occasion_id") ?? "") } },
    });
    if (error || !response.ok) return refused(error, "The occasion could not be removed.");
  } catch {
    return unavailable;
  }
  return done();
}

/** Moves an estimated date for this business only, within the API's limit (FR-034, FR-035). */
export async function setOverride(_previous: ActionState, form: FormData): Promise<ActionState> {
  if (!(await signedIn())) return { ...sessionMissing, values: values(form) };
  const occasionId = String(form.get("occasion_id") ?? "");
  const occurrence = String(form.get("occurrence") ?? "");
  const clear = form.get("intent") === "clear";
  try {
    const client = await getAuthorizedApiClient();
    const path = { occasion_id: occasionId };
    const { error, response } = clear
      ? await client.DELETE("/v1/occasions/{occasion_id}/override", { params: { path, query: { occurrence } } })
      : await client.PUT("/v1/occasions/{occasion_id}/override", {
          params: { path },
          body: { occurrence, date: String(form.get("date") ?? "") },
        });
    if (error || !response.ok) return { ...refused(error, "The date could not be changed."), values: values(form) };
  } catch {
    return { ...unavailable, values: values(form) };
  }
  return done();
}

/** The business's calendar region and timezone (Owner only). */
export async function saveBusinessSettings(_previous: ActionState, form: FormData): Promise<ActionState> {
  if (!(await signedIn())) return { ...sessionMissing, values: values(form) };
  const region = String(form.get("region") ?? "");
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PATCH("/v1/business", {
      body: {
        region: REGIONS.has(region) ? (region as "PK") : null,
        timezone: String(form.get("timezone") ?? "").trim() || null,
        expected_revision: Number(form.get("expected_revision")),
      },
    });
    if (error || !response.ok) return { ...refused(error, "The settings could not be saved."), values: values(form) };
  } catch {
    return { ...unavailable, values: values(form) };
  }
  return done();
}
