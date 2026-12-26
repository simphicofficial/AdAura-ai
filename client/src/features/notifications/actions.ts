"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, refused, requireSession, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";
import { type Unsubscribed, unsubscribe } from "@/server/unsubscribe";

/** Saves whether this member gets occasion emails for the open business (D56). */
export async function saveOccasionEmails(occasions: boolean): Promise<ActionState> {
  await requireSession();
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PUT("/v1/email-preferences", { body: { occasions: occasions === true } });
    if (error || !response.ok) return refused(error, "Your choice could not be saved.");
  } catch {
    return unavailable;
  }
  revalidatePath("/notifications");
  return { status: "saved" };
}

/** The confirm button on /unsubscribe. The token in the link is the permission, not a session. */
export async function stopEmails(_previous: Unsubscribed | null, form: FormData): Promise<Unsubscribed> {
  return unsubscribe(String(form.get("token") ?? ""));
}
