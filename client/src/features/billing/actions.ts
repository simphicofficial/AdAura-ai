"use server";

import { apiError, sessionMissing, signedIn } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import type { components } from "@/server/api-schema";
import { planName } from "./plan-name";

/** What a billing handoff returns to the screen: a Paddle transaction or a portal link. */
export type Handoff =
  | { status: "checkout"; transactionId: string; kind: "subscription" | "top_up" }
  | { status: "portal"; url: string }
  | { status: "error"; code: string; message: string };

type Refused = Extract<Handoff, { status: "error" }>;
type PlanChange = components["schemas"]["PlanChangeOut"];

const UNAVAILABLE: Refused = { status: "error", code: "api_unavailable", message: "Billing is unavailable right now. Try again in a moment." };

/**
 * Asks the API for a Paddle transaction for a plan or a top-up (FR-129, FR-134). The API binds
 * the business and the catalog price on the server; the browser only gets the transaction ID.
 * `key` is the Idempotency-Key the screen made for this click, so a double click opens one
 * checkout.
 */
export async function startCheckout(kind: "subscription" | "top_up", code: string, key: string): Promise<Handoff> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const client = await getAuthorizedApiClient();
    const headers = { "Idempotency-Key": key };
    const { data, error } =
      kind === "subscription"
        ? await client.POST("/v1/billing/checkout", { headers, body: { plan_code: code } })
        : await client.POST("/v1/billing/top-ups", { headers, body: { code } });
    if (!data) {
      const refused = apiError(error);
      return { status: "error", code: refused.code, message: refused.message || "Checkout could not be opened." };
    }
    return { status: "checkout", transactionId: data.transaction_id, kind: data.kind };
  } catch {
    return UNAVAILABLE;
  }
}

/** A short-lived link to Paddle's portal for invoices, payment method and cancellation (FR-139). */
export async function openPortal(): Promise<Handoff> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.POST("/v1/billing/portal");
    if (!data) {
      const refused = apiError(error);
      return { status: "error", code: refused.code, message: refused.message || "The billing portal could not be opened." };
    }
    return { status: "portal", url: data.url };
  } catch {
    return UNAVAILABLE;
  }
}

/** What switching to a plan costs and when it starts (FR-139). Changes nothing. */
export async function previewPlanChange(code: string): Promise<{ status: "preview"; change: PlanChange } | Refused> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.GET("/v1/billing/plan-change", { params: { query: { plan_code: code } } });
    if (!data) {
      const refused = apiError(error);
      return { status: "error", code: refused.code, message: refused.message || "The plan could not be checked." };
    }
    return { status: "preview", change: { ...data, plan_name: planName(data.plan_name) } };
  } catch {
    return UNAVAILABLE;
  }
}

/**
 * Switches the plan at Paddle (FR-139). `kind` is the change the Owner was shown: the API refuses
 * if it became another one, so a free change never turns into a charge.
 */
export async function changePlan(code: string, kind: PlanChange["kind"], key: string): Promise<{ status: "changed" } | Refused> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const client = await getAuthorizedApiClient();
    const { data, error } = await client.POST("/v1/billing/plan-change", { headers: { "Idempotency-Key": key }, body: { plan_code: code, kind } });
    if (!data) {
      const refused = apiError(error);
      return { status: "error", code: refused.code, message: refused.message || "The plan could not be changed." };
    }
    return { status: "changed" };
  } catch {
    return UNAVAILABLE;
  }
}
