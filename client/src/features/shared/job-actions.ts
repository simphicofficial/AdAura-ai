"use server";

import { getAuthorizedApiClient } from "@/server/api";
import { requireSession } from "@/server/actions";

/** The status of one durable job, for the job watcher. Null when it cannot be read. */
export async function readJob(jobId: string): Promise<{ status: string; userMessage: string | null } | null> {
  await requireSession();
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return null;
  try {
    const client = await getAuthorizedApiClient();
    const { data } = await client.GET("/v1/jobs/{job_id}", { params: { path: { job_id: jobId } } });
    return data ? { status: data.status, userMessage: data.user_message ?? null } : null;
  } catch {
    return null;
  }
}
