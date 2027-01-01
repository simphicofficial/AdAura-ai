"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, refused, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { isUuid } from "@/lib/uuid";
import { getAuthorizedApiClient } from "@/server/api";
import { INBOX_SIZE } from "./notices";
import { type Unsubscribed, unsubscribe } from "@/server/unsubscribe";

const MARKED_TOGETHER = 5;

/** Marks the member's own notifications as read. The API takes one at a time. */
export async function markRead(ids: string[]): Promise<ActionState> {
  if (!(await signedIn())) return sessionMissing;
  const wanted = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && isUuid(id)).slice(0, INBOX_SIZE);
  let problem: ActionState | null = null;
  try {
    const client = await getAuthorizedApiClient();
    for (let at = 0; at < wanted.length && !problem; at += MARKED_TOGETHER) {
      const marked = await Promise.all(
        wanted.slice(at, at + MARKED_TOGETHER).map((id) =>
          client.PATCH("/v1/notifications/{notification_id}", { params: { path: { notification_id: id } }, body: { read: true } }),
        ),
      );
      const failed = marked.find(({ error, response }) => error || !response.ok);
      if (failed) problem = refused(failed.error, "This could not be saved. Try again.");
    }
  } catch {
    problem = unavailable;
  }
  // The sidebar's count is in the layout. Part of a long list may have been saved before a refusal.
  revalidatePath("/", "layout");
  return problem ?? { status: "saved" };
}

/** Saves whether this member gets occasion emails for the open business (D56). */
export async function saveOccasionEmails(occasions: boolean): Promise<ActionState> {
  if (!(await signedIn())) return sessionMissing;
  try {
    const client = await getAuthorizedApiClient();
    const { error, response } = await client.PUT("/v1/email-preferences", { body: { occasions: occasions === true } });
    if (error || !response.ok) return refused(error, "Your choice could not be saved.");
  } catch {
    return unavailable;
  }
  revalidatePath("/organization");
  return { status: "saved" };
}

/** The confirm button on /unsubscribe. The token in the link is the permission, not a session. */
export async function stopEmails(_previous: Unsubscribed | null, form: FormData): Promise<Unsubscribed> {
  return unsubscribe(String(form.get("token") ?? ""));
}
