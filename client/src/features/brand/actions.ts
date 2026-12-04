"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { getAuthorizedApiClient } from "@/server/api";
import { brandFieldNames, brandSteps, stepOfFirstMissing } from "./fields";

export type BrandActionState = {
  status: "idle" | "error" | "saved";
  code?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
};

const messages: Record<string, string> = {
  forbidden: "Only an Owner or Editor can change the brand profile.",
  stale_revision: "The brand profile changed since you opened this page. Reload to see the latest, then try again.",
  incomplete: "Complete the required brand details first.",
  invalid_input: "Check the highlighted fields and try again.",
  brand_unavailable: "The brand profile is not available right now. Try again.",
  api_unavailable: "The campaign API is unavailable. Try again.",
};

const required = brandFieldNames.filter((name) => name !== "accent_color");
type Intent = "save" | "continue" | "back" | "skip" | "finish";
const intents = new Set<string>(["save", "continue", "back", "skip", "finish"]);

function errorBody(body: unknown): { code: string; fieldErrors: Record<string, string> } {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const raw = record.field_errors;
  const fieldErrors: Record<string, string> = {};
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw)) {
      fieldErrors[key.replace(/^fields\./, "")] = String(value);
    }
  }
  return { code: typeof record.code === "string" ? record.code : "unexpected_response", fieldErrors };
}

/**
 * One server action for the onboarding steps and the Brand profile editor. The API decides
 * who may edit, whether the revision is current and whether the profile is complete.
 */
export async function saveBrand(_previous: BrandActionState, form: FormData): Promise<BrandActionState> {
  if (!clerkConfigured()) redirect("/sign-in");
  // Server Functions are reachable by POST from anywhere: check the session here too.
  const { userId, orgId } = await auth();
  if (!userId || !orgId) redirect("/sign-in");

  const intent = String(form.get("intent") ?? "save");
  const mode = form.get("mode") === "wizard" ? "wizard" : "editor";
  const stepNumber = Number(form.get("step"));
  const step = Number.isInteger(stepNumber) && stepNumber >= 1 && stepNumber <= 4 ? stepNumber : 1;
  const expectedRevision = Number(form.get("expected_revision"));
  if (!intents.has(intent) || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
    return { status: "error", code: "invalid_input", message: messages.invalid_input };
  }

  // Only the fields this form rendered are sent, so a step never clears another step's values.
  const fields: Record<string, string | null> = {};
  for (const name of brandFieldNames) {
    if (!form.has(name)) continue;
    fields[name] = String(form.get(name) ?? "").trim() || null;
  }

  let action: "save" | "skip" | "finish" = intent === "skip" ? "skip" : intent === "finish" ? "finish" : "save";
  if (mode === "editor" && intent === "save") {
    // Saving the whole profile with every required field filled completes the setup.
    action = required.every((name) => fields[name]) ? "finish" : "save";
  }

  let failure: BrandActionState | null = null;
  let missing: string[] = [];
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PUT("/v1/brand", {
      body: {
        fields: fields as never,
        action,
        expected_revision: expectedRevision,
        return_step: action === "skip" ? step : null,
      },
    });
    if (error || !response.ok) {
      const { code, fieldErrors } = errorBody(error);
      missing = Object.keys(fieldErrors);
      failure = {
        status: "error",
        code,
        message: messages[code] ?? "The brand profile could not be saved.",
        fieldErrors,
      };
    }
  } catch {
    failure = { status: "error", code: "api_unavailable", message: messages.api_unavailable };
  }

  if (failure) {
    // Finishing with gaps sends the member to the first step that still needs an answer.
    if (mode === "wizard" && action === "finish" && failure.code === "incomplete") {
      const target = stepOfFirstMissing(missing) ?? 1;
      redirect(`/onboarding?step=${target}&check=1`);
    }
    return failure;
  }

  // The page re-renders with the new revision, so the next save is not reported as stale.
  revalidatePath("/brand");
  revalidatePath("/desk");
  if (mode === "editor") return { status: "saved" };
  if (action === "skip") redirect("/desk?brand=deferred");
  if (action === "finish") redirect("/desk?brand=complete");
  const last = brandSteps.length;
  const next = (intent as Intent) === "back" ? Math.max(1, step - 1) : Math.min(last, step + 1);
  redirect(`/onboarding?step=${next}`);
}
