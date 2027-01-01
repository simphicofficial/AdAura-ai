"use server";

import { getAuthorizedApiClient } from "@/server/api";
import { signedIn } from "@/server/actions";

/** Where work in the background stands. "done" means the page has something new to show, good or bad. */
export type WorkStatus = "queued" | "running" | "retrying" | "done";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Not there for this member any more: the page itself says why, so it is read again. */
const GONE = new Set([403, 404, 409]);

/** The status of one durable job. Null when it cannot be read now. */
export async function readJob(jobId: string): Promise<WorkStatus | null> {
  if (!(await signedIn())) return null;
  if (!UUID.test(jobId)) return null;
  try {
    const client = await getAuthorizedApiClient();
    const { data, response } = await client.GET("/v1/jobs/{job_id}", { params: { path: { job_id: jobId } } });
    if (GONE.has(response.status)) return "done";
    if (!data) return null;
    return data.status === "queued" || data.status === "running" || data.status === "retrying" ? data.status : "done";
  } catch {
    return null;
  }
}

/** Several jobs at once: "done" as soon as one has ended, because the page then has something new to show. */
export async function readJobs(ids: string[]): Promise<WorkStatus | null> {
  const states = await Promise.all(ids.slice(0, 12).map(readJob));
  return states.includes("done") ? "done" : (states.find((state) => state !== null) ?? null);
}

/**
 * Where a campaign's plan draft stands. The campaign decides whether drafting is over, because the job in
 * the address may be missing or belong to an earlier draft; the job only adds detail while it is active.
 */
export async function readDraft(campaignId: string, jobId?: string): Promise<WorkStatus | null> {
  if (!(await signedIn())) return null;
  if (!UUID.test(campaignId)) return null;
  // Read before the campaign: a draft that ends between the two reads then shows in the campaign, not one check later.
  const job = jobId ? await readJob(jobId) : null;
  try {
    const client = await getAuthorizedApiClient();
    const { data, response } = await client.GET("/v1/campaigns/{campaign_id}", { params: { path: { campaign_id: campaignId } } });
    if (GONE.has(response.status)) return "done";
    if (!data) return null;
    if (data.stage !== "planning") return "done";
  } catch {
    return null;
  }
  return job && job !== "done" ? job : "running";
}
