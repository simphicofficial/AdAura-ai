"use client";

import { Check } from "lucide-react";
import { TwinLoader } from "@/components/brand/twin-loader";
import { Button } from "@/components/ui/button";
import { readDraft } from "@/features/shared/job-actions";
import { useWork, type Work } from "@/features/shared/use-work";
import { cn } from "@/lib/utils";

// What really happens, in order. The API reports no smaller steps, so none are made up here.
const steps = ["Your brief is saved", "AdAura plans the audience, dates and budget", "You check the plan and approve it"];
const NOW = 1;

function note({ state, slow, lost, stopped }: Work): string {
  if (stopped) return "Your plan is not ready yet.";
  if (lost) return "AdAura could not be reached. Checking again…";
  if (state === "retrying") return "That didn’t work the first time. Trying again.";
  if (slow) return "This is taking longer than usual.";
  if (state === "queued") return "Waiting to start.";
  return "AdAura is working from your brief and brand profile.";
}

/** A plan being drafted (FR-123): follows it live and shows the plan as soon as it is ready. */
export function DraftProgress({ campaignId, jobId }: { campaignId: string; jobId?: string }) {
  const work = useWork(() => readDraft(campaignId, jobId));
  return (
    <section
      aria-label="Plan progress"
      className="mb-6 grid justify-items-center gap-6 rounded-[20px] border border-border bg-linear-to-br from-seashell to-card px-5 py-9 text-center sm:py-11"
    >
      <TwinLoader className={cn(work.stopped && "opacity-40")} />
      <div className="grid gap-2">
        <h2 className="text-[clamp(1.75rem,3.2vw,2.75rem)] leading-tight font-semibold tracking-[-0.04em]">
          Drafting your campaign <em className="display-accent">plan.</em>
        </h2>
        <p role="status" className="text-[15px]">
          {note(work)}
        </p>
        <p className="text-sm text-muted-foreground">You can leave this page. Your plan will be here when you come back.</p>
      </div>
      {work.stopped && (
        <Button variant="outline" onClick={work.again}>
          Check again
        </Button>
      )}
      <ol aria-label="What happens" className="grid w-full max-w-[400px] gap-3 rounded-[14px] bg-card px-4.5 py-4 text-left text-[13px] shadow-card">
        {steps.map((step, index) => (
          <li key={step} aria-current={index === NOW ? "step" : undefined} className={cn("flex items-center gap-3", index === NOW ? "text-rusty-spice" : "text-muted-foreground")}>
            <span
              aria-hidden="true"
              className={cn(
                "grid size-[26px] shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums",
                index < NOW ? "bg-onyx text-white" : index === NOW ? "bg-seashell text-rusty-spice" : "bg-muted",
              )}
            >
              {index < NOW ? <Check className="size-3.5" /> : index + 1}
            </span>
            <span>
              {step}
              {index < NOW && <span className="sr-only"> (done)</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
