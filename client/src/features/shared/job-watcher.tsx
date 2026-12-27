"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TaskProgress } from "@/components/app/task-progress";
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
  const [state, setState] = useState<"queued" | "running" | "retrying">("running");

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
      if (job && ACTIVE.has(job.status) && !stopped) {
        setState(job.status as "queued" | "running" | "retrying");
      }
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

  return <TaskProgress state={slow ? "slow" : state} title={`${label}…`} />;
}
