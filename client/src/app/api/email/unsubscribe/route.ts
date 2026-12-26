import { type NextRequest, NextResponse } from "next/server";
import { unsubscribe } from "@/server/unsubscribe";

// Long enough for two tries while the API wakes up.
export const maxDuration = 120;

const answers = { done: 200, invalid: 404, unavailable: 503 } as const;

/**
 * The unsubscribe button that mail programs show beside the sender (RFC 8058). They send a POST
 * without cookies and expect an empty answer; any status but 2xx tells them it did not work.
 */
export async function POST(request: NextRequest) {
  const { status } = await unsubscribe(request.nextUrl.searchParams.get("token") ?? "");
  return new NextResponse(null, { status: answers[status] });
}

/** Opened as a page instead: ask first, because mail scanners open every link. */
export function GET(request: NextRequest) {
  const page = new URL("/unsubscribe", request.nextUrl);
  page.search = request.nextUrl.search;
  return NextResponse.redirect(page);
}
