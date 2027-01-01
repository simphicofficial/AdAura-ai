import { after } from "next/server";
import { getApiClient } from "@/server/api";

/** Long enough to reach the API's host, which then starts the API by itself. */
const KNOCK_MS = 5_000;

/**
 * The live API sleeps after a quiet time and needs about a minute to start (D79). The sign-in pages knock here,
 * so that it starts while somebody signs in and not only afterwards. Nobody waits for the answer.
 */
export function POST(): Response {
  after(() =>
    getApiClient()
      .GET("/health", { signal: AbortSignal.timeout(KNOCK_MS) })
      .catch(() => undefined),
  );
  return new Response(null, { status: 204 });
}
