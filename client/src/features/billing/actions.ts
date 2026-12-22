"use server";

import { requireSession, apiError } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";

/** What a billing handoff returns to the screen: a Paddle transaction or a portal link. */
export type Handoff =
  | { status: "checkout"; transactionId: string; kind: "subscription" | "top_up" }
  | { status: "portal"; url: string }
  | { status: "error"; code: string; message: string };

const UNAVAILABLE: Handoff = { status: "error", code: "api_unavailable", message: "Billing is unavailable right now. Try again in a moment." };

/**
 * Asks the API for a Paddle transaction for a plan or a top-up (FR-129, FR-134). The API binds
 * the business and the catalog price on the server; the browser only gets the transaction ID.
 * `key` is the Idempotency-Key the screen made for this click, so a double click opens one
 * checkout.
 */
export async function startCheckout(kind: "subscription" | "top_up", code: string, key: string): Promise<Handoff> {
  await requireSession();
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
  await requireSession();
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
