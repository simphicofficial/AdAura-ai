"use client";

// Fixtures for the Phase 4 task states. Nothing here calls the API.
import { useState } from "react";
import { TaskProgress, type TaskState } from "@/components/app/task-progress";
import { Button } from "@/components/ui/button";

const order: TaskState[] = ["queued", "running", "slow", "retrying", "waiting", "partial", "completed", "failed"];

export function Tasks() {
  const [index, setIndex] = useState(0);
  const state = order[index];
  return (
    <section aria-label="Task progress samples" className="pill-buttons grid gap-4 lg:grid-cols-2">
      <div className="grid content-start gap-3 lg:col-span-2">
        <TaskProgress state={state} title="Drafting your plan…" />
        <Button variant="outline" className="w-fit" onClick={() => setIndex((index + 1) % order.length)}>
          Next state
        </Button>
      </div>
      {order.map((each) => (
        <TaskProgress
          key={each}
          state={each}
          title="Creating your pictures…"
          progress={each === "partial" ? { done: 2, total: 3 } : each === "completed" ? { done: 3, total: 3 } : undefined}
          action={each === "failed" || each === "partial" ? <Button size="sm">Try again</Button> : undefined}
        />
      ))}
    </section>
  );
}
