import { auth } from "@clerk/nextjs/server";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { getAuthorizedApiClient } from "@/server/api";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The browser reconnects by itself, each time with a fresh session and from the last event it saw. */
const LIFETIME_MS = 55_000;

/**
 * The API's progress events for the signed-in member's business, passed on to the browser.
 * An EventSource cannot send the bearer token, and a token must not stand in an address, so this
 * route adds it. It reads nothing from the events and stores nothing.
 */
export async function GET(request: Request): Promise<Response> {
  if (!clerkConfigured()) return new Response(null, { status: 401 });
  const { userId, orgId } = await auth();
  if (!userId || !orgId) return new Response(null, { status: 401 });

  const lastEventId = request.headers.get("last-event-id");
  let events: ReadableStream<Uint8Array>;
  try {
    const client = await getAuthorizedApiClient();
    const { data, response } = await client.GET("/v1/events", {
      parseAs: "stream",
      params: { header: lastEventId ? { "Last-Event-ID": lastEventId } : {} },
      signal: request.signal,
    });
    if (!response.ok || !data) return new Response(null, { status: response.status });
    events = data as ReadableStream<Uint8Array>;
  } catch {
    return new Response(null, { status: 502 });
  }

  const reader = events.getReader();
  const end = setTimeout(() => void reader.cancel().catch(() => undefined), LIFETIME_MS);
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await reader.read().catch(() => ({ done: true as const, value: undefined }));
      if (!next.done) return controller.enqueue(next.value);
      clearTimeout(end);
      controller.close();
    },
    cancel() {
      clearTimeout(end);
      return reader.cancel();
    },
  });
  return new Response(body, {
    // no-transform keeps compression from holding events back.
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
  });
}
