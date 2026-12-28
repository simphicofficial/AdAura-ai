"use client";

import { Button } from "@/components/ui/button";
import { readJobs } from "./job-actions";
import { useWork } from "./use-work";

/**
 * Follows background jobs whose progress the screen already shows in its own place, and refreshes the page
 * when one of them ends. It only speaks up when that takes long or AdAura cannot be reached.
 */
export function FollowJobs({ ids }: { ids: string[] }) {
  return ids.length > 0 ? <Following key={ids.join()} ids={ids} /> : null;
}

function Following({ ids }: { ids: string[] }) {
  const { slow, lost, stopped, again } = useWork(() => readJobs(ids));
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
