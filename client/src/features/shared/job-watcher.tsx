"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { readJob } from "./job-actions";

const ACTIVE = new Set(["queued", "running", "retrying"]);
const INTERVAL_MS = 2_000;
const GIVE_UP_MS = 90_000;

/**
 * Follows one background job and refreshes the page when it ends, so the server component
 * renders the result. Progress events (SSE) replace this polling in a later slice (D46).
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
    <div role="status" aria-live="polite" className="grid gap-2 rounded-lg border border-info/15 bg-info-soft px-3.5 py-3 text-sm text-info">
      <p className="flex items-center gap-2 font-medium">
        {!slow && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        {slow ? "This is taking longer than usual. Reload to check again." : `${label}…`}
      </p>
      {!slow && (
        <span className="h-1 overflow-hidden rounded-full bg-info/15" aria-hidden="true">
          <span className="block h-full w-1/3 animate-[progress-slide_1.4s_ease-in-out_infinite] rounded-full bg-info" />
        </span>
      )}
    </div>
  );
}
