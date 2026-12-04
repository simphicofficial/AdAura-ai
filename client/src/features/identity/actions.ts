"use server";

import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

const roles = new Set(["owner", "editor", "viewer"]);

/** Owner changes a member's role. The API enforces the Owner check, revision and last-Owner rule. */
export async function changeMemberRole(form: FormData) {
  if (!clerkConfigured()) {
    redirect("/sign-in");
  }
  // Server Functions are reachable by POST from anywhere: check the session here too.
  const { userId, orgId } = await auth();
  if (!userId || !orgId) {
    redirect("/sign-in");
  }

  const membershipId = String(form.get("membership_id") ?? "");
  const role = String(form.get("role") ?? "");
  const expectedRevision = Number(form.get("expected_revision"));
  if (!membershipId || !roles.has(role) || !Number.isInteger(expectedRevision)) {
    redirect("/desk?team_error=invalid_request");
  }

  let outcome = "team_saved=1";
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PATCH("/v1/members/{membership_id}", {
      params: { path: { membership_id: membershipId } },
      body: { role: role as "owner" | "editor" | "viewer", expected_revision: expectedRevision },
    });
    if (error) {
      outcome = `team_error=${encodeURIComponent(toFailure(response.status, error).code)}`;
    }
  } catch {
    outcome = "team_error=api_unavailable";
  }
  redirect(`/desk?${outcome}`);
}
