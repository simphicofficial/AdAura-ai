"use client";

import { Button } from "@/components/ui/button";
import { readJobs, type WorkStatus } from "./job-actions";
import { useWork } from "./use-work";

/**
 * Follows background jobs whose progress the screen already shows in its own place, and refreshes the page
 * when one of them ends. It only speaks up when that takes long or AdAura cannot be reached.
 */
export function FollowJobs({ ids }: { ids: string[] }) {
  return ids.length > 0 ? <FollowWork key={ids.join()} check={() => readJobs(ids)} /> : null;
}

/** The same for any work that `check` can read. Give it a key that changes when the work does. */
export function FollowWork({ check }: { check: () => Promise<WorkStatus | null> }) {
  const { slow, lost, stopped, again } = useWork(check);
  const text = lost
    ? "AdAura could not be reached. Checking again…"
    : stopped || slow
      ? "This is taking longer than usual. It carries on if you leave this page."
      : null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground empty:hidden">
      {text}
      {stopped && (
        <Button size="sm" variant="outline" onClick={again}>
          Check again
        </Button>
      )}
    </div>
  );
}
