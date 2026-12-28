"use client";

import { TaskProgress } from "@/components/app/task-progress";
import { Button } from "@/components/ui/button";
import { readJob } from "./job-actions";
import { useWork } from "./use-work";

/** Follows one background job in a line of its own and refreshes the page when it ends. */
export function JobWatcher({ jobId, label }: { jobId: string; label: string }) {
  const { state, slow, lost, stopped, again } = useWork(() => readJob(jobId));
  return (
    <TaskProgress
      state={slow || stopped ? "slow" : state}
      title={`${label}…`}
      note={lost ? "AdAura could not be reached. Checking again…" : undefined}
      action={
        stopped && (
          <Button size="sm" variant="outline" onClick={again}>
            Check again
          </Button>
        )
      }
    />
  );
}
