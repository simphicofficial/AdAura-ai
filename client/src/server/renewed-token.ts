import "server-only";

import { clerkClient } from "@clerk/nextjs/server";

type Session = { sessionId: string | null; orgId?: string | null };

/** The business a Clerk session token speaks for. Read only to compare: the API is what verifies the token. */
function businessIn(token: string): string | undefined {
  const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as { o?: { id?: string } };
  return claims.o?.id;
}

/**
 * A fresh token for the same session, or null. Clerk refuses it when the member has signed out. It makes the
 * token for the business the session uses now, so a member who moved to another one meanwhile gets none:
 * this page was asked for the earlier business and must not show the data of two.
 */
export async function renewedToken({ sessionId, orgId }: Session): Promise<string | null> {
  if (!sessionId || !orgId) return null;
  try {
    const { sessions } = await clerkClient();
    const { jwt } = await sessions.getToken(sessionId);
    return businessIn(jwt) === orgId ? jwt : null;
  } catch {
    return null;
  }
}
