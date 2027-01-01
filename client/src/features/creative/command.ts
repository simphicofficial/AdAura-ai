import "server-only";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { type ActionState, apiError, sessionMissing, signedIn, unavailable } from "@/server/actions";
import { getAuthorizedApiClient } from "@/server/api";

/**
 * How one request to change a campaign's photos or ads ended. `repeat` means nobody can tell whether it
 * was done, so the next try must carry the same Idempotency-Key and cannot act or charge twice.
 */
export type CommandResult =
  | { ok: true }
  | { ok: false; code: string; message: string; repeat: boolean; fields: Record<string, string>; findings: { field: string; problem: string }[] };

type Client = Awaited<ReturnType<typeof getAuthorizedApiClient>>;
type Answer = { data?: unknown; error?: unknown; response: Response };

const KEY = /^[0-9a-f-]{36}$/i;

/** Checks the session, sends one command with its key, and marks the campaign's pages to be read again. */
export async function command(campaignId: string | null, key: string, fallback: string, send: (client: Client, headers: { "Idempotency-Key": string }) => Promise<Answer>): Promise<CommandResult> {
  const unsent = ({ code = "", message = "" }: ActionState): CommandResult => ({ ok: false, code, message, repeat: true, fields: {}, findings: [] });
  if (!(await signedIn())) return unsent(sessionMissing);
  let answer: Answer;
  try {
    answer = await send(await getAuthorizedApiClient(), { "Idempotency-Key": KEY.test(key) ? key : randomUUID() });
  } catch {
    return unsent(unavailable);
  }
  // A refusal often means the page is out of date, so it is read again either way.
  if (campaignId) revalidatePath(`/campaigns/${campaignId}`, "layout");
  if (answer.response.ok) return { ok: true };
  const { code, message, fieldErrors } = apiError(answer.error);
  const { status } = answer.response;
  const found = (answer.error as { findings?: unknown } | undefined)?.findings;
  return {
    ok: false,
    code,
    message: message || fallback,
    repeat: status >= 500 || status === 429 || code === "idempotency_in_progress",
    fields: fieldErrors,
    findings: Array.isArray(found) ? found.map((each) => ({ field: String(each?.field ?? ""), problem: String(each?.code ?? each?.problem ?? "") })) : [],
  };
}
