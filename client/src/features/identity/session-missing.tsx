import { auth } from "@clerk/nextjs/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { WorkspaceProblem } from "./membership-pending";
import { ReloadPage } from "./reload-page";

/**
 * In place of a page that found no session or no business (D78).
 *
 * A session can be missing for a moment while Clerk renews it. Clerk repairs that only on a full page load, so a
 * change of tabs loads the page again. A redirect would be kept with the visited tabs (`staleTimes`) and replayed:
 * the sign-in page sends a signed-in person straight back.
 *
 * A component, because some pages handle their failures inside try/catch, where a redirect would be lost.
 */
export async function SessionMissing() {
  const { userId, orgId, redirectToSignIn } = await auth({ treatPendingAsSignedOut: false });
  // Clerk has a session after all, so neither a reload nor signing in again would help.
  if (userId && orgId) return <WorkspaceProblem code="session_rejected" />;
  if (!(await isFullPageLoad())) return <ReloadPage />;
  if (!userId) return redirectToSignIn();
  redirect("/select-business");
}

/** Clerk's own rule for the requests it can repair. Only these may redirect, so a reload never repeats itself. */
async function isFullPageLoad(): Promise<boolean> {
  const request = await headers();
  const target = request.get("sec-fetch-dest");
  return target ? target === "document" || target === "iframe" : Boolean(request.get("accept")?.startsWith("text/html"));
}
