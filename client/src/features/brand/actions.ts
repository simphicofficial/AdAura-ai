"use server";

import { revalidatePath } from "next/cache";
import { apiError, sessionMissing, signedIn } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import { type BrandFieldName, brandFieldNames } from "./fields";

type Failure = {
  status: "error";
  code?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
};
export type BrandActionState = Failure | { status: "idle" | "saved"; code?: undefined; message?: undefined; fieldErrors?: undefined };
export type SetupResult = Failure | { status: "saved"; revision: number; message?: undefined; fieldErrors?: undefined };

type Action = "save" | "skip" | "finish";
type Fields = Partial<Record<BrandFieldName, string | null>>;

const messages: Record<string, string> = {
  forbidden: "Only an Owner or Editor can change the brand profile.",
  stale_revision: "The brand profile changed since you opened this page. Reload to see the latest, then try again.",
  incomplete: "Complete the required brand details first.",
  read_only: "This business is read-only until billing is recovered.",
  invalid_input: "Check the highlighted fields and try again.",
  brand_unavailable: "The brand profile is not available right now. Try again.",
  api_unavailable: "AdAura could not be reached. Try again.",
  membership_pending: "Your business is almost ready. Try again in a few seconds.",
};

const required = brandFieldNames.filter((name) => name !== "accent_color");

/** The API reports brand field errors as `fields.<name>`; the forms use the bare name. */
function failureOf(body: unknown): Failure {
  const { code, fieldErrors } = apiError(body);
  return {
    status: "error",
    code,
    message: messages[code] ?? "The brand profile could not be saved.",
    fieldErrors: Object.fromEntries(Object.entries(fieldErrors).map(([key, value]) => [key.replace(/^fields\./, ""), value])),
  };
}

/**
 * The one way to save the brand profile. The API decides who may edit, whether the revision is current
 * and whether the profile is complete.
 */
async function putBrand(fields: Fields, action: Action, expectedRevision: number, returnStep: number | null): Promise<SetupResult> {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) return { status: "error", code: "invalid_input", message: messages.invalid_input };
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.PUT("/v1/brand", {
      body: { fields: fields as never, action, expected_revision: expectedRevision, return_step: returnStep },
    });
    if (!data) return failureOf(error);
    return { status: "saved", revision: data.revision };
  } catch {
    return { status: "error", code: "api_unavailable", message: messages.api_unavailable };
  }
}

const tidy = (value: unknown) => String(value ?? "").trim() || null;

/** The Brand profile page. Only the fields it sent are saved, so a hidden field is never cleared. */
export async function saveBrand(_previous: BrandActionState, form: FormData): Promise<BrandActionState> {
  if (!(await signedIn())) return sessionMissing;
  const fields: Fields = {};
  for (const name of brandFieldNames) if (form.has(name)) fields[name] = tidy(form.get(name));
  // Saving the whole profile with every required field filled completes the setup.
  const action = required.every((name) => fields[name]) ? "finish" : "save";
  const result = await putBrand(fields, action, Number(form.get("expected_revision")), null);
  if (result.status !== "saved") return result;
  // The pages re-render with the new revision, so the next save is not reported as stale.
  revalidatePath("/brand");
  revalidatePath("/desk");
  return { status: "saved" };
}

/**
 * One step of the setup. `step` counts from 0; a setup that is left opens there again. Nothing is revalidated
 * here: that would re-render the setup page itself, which sends a finished setup to the Brand page. The form
 * opens the overview with `openFresh` instead.
 */
export async function saveSetup(answers: { action: Action; step: number; expectedRevision: number; fields: Fields }): Promise<SetupResult> {
  if (!(await signedIn())) return sessionMissing;
  const fields: Fields = {};
  for (const name of brandFieldNames) if (Object.hasOwn(answers.fields, name)) fields[name] = tidy(answers.fields[name]);
  return putBrand(fields, answers.action, answers.expectedRevision, answers.action === "skip" ? answers.step + 1 : null);
}
