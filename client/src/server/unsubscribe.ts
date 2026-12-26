import "server-only";

import { getApiClient } from "./api";

export type Unsubscribed = { status: "done"; businessName: string } | { status: "invalid" } | { status: "unavailable" };

const TOKEN = /^[A-Za-z0-9_-]{20,200}$/;
const TRIES = 2;
// The API sleeps when nobody uses it and needs up to a minute to wake; the request waits for it.
const WAIT_MS = 55_000;

/**
 * Turns off the emails that the token in a link belongs to (D56). Needs no session, and repeating
 * it is harmless. It answers "done" only when the API saved the choice: somebody who asked for no
 * more emails must never be told so wrongly.
 */
export async function unsubscribe(token: string): Promise<Unsubscribed> {
  if (!TOKEN.test(token)) return { status: "invalid" };
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    try {
      const { data, response } = await getApiClient().POST("/v1/email/unsubscribe", { body: { token }, signal: AbortSignal.timeout(WAIT_MS) });
      if (data) return { status: "done", businessName: data.business_name };
      if (response.status === 404 || response.status === 422) return { status: "invalid" };
    } catch {
      // Asleep or unreachable: try once more.
    }
  }
  return { status: "unavailable" };
}
