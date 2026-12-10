"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { readJob } from "./job-actions";

const ACTIVE = new Set(["queued", "running", "retrying"]);
const INTERVAL_MS = 2_000;
const GIVE_UP_MS = 90_000;

/**
 * Follows one background job and refreshes the page when it ends, so the server component
 * renders the result. Progress events (SSE) replace this polling in a later slice (D45).
 */
export function JobWatcher({ jobId, label }: { jobId: string; label: string }) {
  const router = useRouter();
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    let stopped = false;
    const started = Date.now();
    const timer = setInterval(async () => {
      if (stopped) return;
      if (Date.now() - started > GIVE_UP_MS) {
        stopped = true;
        clearInterval(timer);
        setSlow(true);
        return;
      }
      const job = await readJob(jobId);
      if (job && !ACTIVE.has(job.status) && !stopped) {
        stopped = true;
        clearInterval(timer);
        router.refresh();
      }
    }, INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [jobId, router]);

  return (
    <p className="job-status" role="status" aria-live="polite">
      {slow ? "This is taking longer than usual. Reload to check again." : `${label}…`}
    </p>
  );
}
