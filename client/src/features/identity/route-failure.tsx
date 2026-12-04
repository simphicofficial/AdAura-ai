import { redirect } from "next/navigation";
import type { ApiFailure } from "@/server/api";
import { MembershipPending, WorkspaceProblem } from "./membership-pending";

/** The panel for a failed workspace request, shared by every route that reads the current member. */
export function routeFailure(failure: ApiFailure) {
  // The layout already found a Clerk session, so redirecting a 401 to /sign-in would loop
  // (Clerk sends a signed-in visitor straight back here). Explain the rejection instead.
  if (failure.status === 401) return <WorkspaceProblem code="session_rejected" />;
  if (failure.code === "organization_required") redirect("/select-business");
  return failure.code === "membership_pending" ? (
    <MembershipPending />
  ) : (
    <WorkspaceProblem code={failure.code} />
  );
}
