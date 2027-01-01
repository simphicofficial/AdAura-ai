"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import type { RoleName } from "@/features/identity/role-badge";

// The API owns every team rule (Owner only, revision check, last Owner, duplicate invitations)
// and keeps Clerk in step, so these actions only carry the request and its refusal.

type ApiClient = Awaited<ReturnType<typeof getAuthorizedApiClient>>;

async function change(run: (client: ApiClient) => Promise<{ error?: unknown }>): Promise<ActionState> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const { error } = await run(await getAuthorizedApiClient());
    // Re-read after a refusal too: a stale change means the list on screen is out of date.
    revalidatePath("/organization");
    return error ? refused(error, "That change could not be saved. Try again in a moment.") : { status: "saved" };
  } catch {
    return unavailable;
  }
}

export async function inviteMember(email: string, role: RoleName, idempotencyKey: string): Promise<ActionState> {
  return change((client) =>
    client.POST("/v1/invitations", { headers: { "Idempotency-Key": idempotencyKey }, body: { email, role } }),
  );
}

export async function cancelInvitation(invitationId: string): Promise<ActionState> {
  return change((client) => client.DELETE("/v1/invitations/{invitation_id}", { params: { path: { invitation_id: invitationId } } }));
}

export async function changeMemberRole(membershipId: string, role: RoleName, revision: number): Promise<ActionState> {
  return change((client) =>
    client.PATCH("/v1/members/{membership_id}", {
      params: { path: { membership_id: membershipId } },
      body: { role, expected_revision: revision },
    }),
  );
}

export async function removeMember(membershipId: string, revision: number): Promise<ActionState> {
  return change((client) =>
    client.DELETE("/v1/members/{membership_id}", {
      params: { path: { membership_id: membershipId }, query: { expected_revision: revision } },
    }),
  );
}
