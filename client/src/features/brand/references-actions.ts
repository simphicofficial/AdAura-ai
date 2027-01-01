"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";

const FALLBACK = "The competitor references could not be saved.";

function refresh() {
  revalidatePath("/brand");
  revalidatePath("/onboarding");
}

/** Saves up to three competitor websites (FR-021). Blank inputs are dropped; order is kept. */
export async function saveReferences(_previous: ActionState, form: FormData): Promise<ActionState> {
  const urls = [0, 1, 2].map((i) => String(form.get(`url_${i}`) ?? "").trim());
  const values = Object.fromEntries(urls.map((url, i) => [`url_${i}`, url]));
  if (!(await signedIn())) return { ...sessionMissing, values };
  // Positions are reported by index, so blanks are removed only after remembering where each URL was typed.
  const kept = urls.map((url, input) => ({ url, input })).filter((entry) => entry.url);
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PUT("/v1/brand/references", { body: { urls: kept.map((entry) => entry.url) } });
    if (error || !response.ok) {
      const state = refused(error, FALLBACK);
      // The API names `urls.<index in the sent list>`; the form names its own inputs.
      const fieldErrors: Record<string, string> = {};
      for (const [key, message] of Object.entries(state.fieldErrors ?? {})) {
        const sent = Number(key.replace(/^urls\./, ""));
        const input = kept[sent]?.input;
        if (input !== undefined) fieldErrors[`url_${input}`] = message;
      }
      return { ...state, fieldErrors, values };
    }
  } catch {
    return { ...unavailable, values };
  }
  refresh();
  return { status: "saved" };
}

/** Asks the API to read a failed reference again (FR-022). */
export async function retryReference(_previous: ActionState, form: FormData): Promise<ActionState> {
  if (!(await signedIn())) return sessionMissing;
  const referenceId = String(form.get("reference_id") ?? "");
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.POST("/v1/brand/references/{reference_id}/retry", {
      params: { path: { reference_id: referenceId } },
    });
    if (error || !response.ok) return refused(error, "The reference could not be retried.");
  } catch {
    return unavailable;
  }
  refresh();
  return { status: "saved" };
}
