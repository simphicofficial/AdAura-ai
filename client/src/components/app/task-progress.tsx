import { Hourglass, RotateCcw } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { CheckIcon, TimingIcon, WarningIcon } from "@/components/icons";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * Work that carries on after the click: drafting, reading, generating. The API's job statuses map to
 * queued, running, retrying, waiting, completed and failed; `slow` and `partial` are what the screen
 * itself can tell. A bar with a length is drawn only from real counts, never from a guess.
 */
export type TaskState = "queued" | "running" | "slow" | "retrying" | "waiting" | "partial" | "completed" | "failed";

const states: Record<TaskState, { icon: ComponentType<{ className?: string }> | null; note: string | null; moving: boolean }> = {
  queued: { icon: Hourglass, note: "Waiting to start.", moving: false },
  running: { icon: null, note: null, moving: true },
  slow: { icon: TimingIcon, note: "This is taking longer than usual. It carries on if you leave this page.", moving: false },
  retrying: { icon: RotateCcw, note: "That didn’t work the first time. Trying again.", moving: true },
  waiting: { icon: TimingIcon, note: "Waiting for your decision.", moving: false },
  partial: { icon: WarningIcon, note: "Some of it is ready. The rest didn’t finish.", moving: false },
  completed: { icon: CheckIcon, note: "Done.", moving: false },
  failed: { icon: WarningIcon, note: "This didn’t finish.", moving: false },
};

export function TaskProgress({
  state,
  title,
  note,
  progress,
  action,
  className,
}: {
  state: TaskState;
  /** What is being done, such as "Drafting your plan…". */
  title: string;
  /** Replaces the standard line, for example with the API's message for the user. */
  note?: ReactNode;
  progress?: { done: number; total: number };
  action?: ReactNode;
  className?: string;
}) {
  const { icon: Icon, note: standard, moving } = states[state];
  const line = note ?? standard;
  const counted = progress && progress.total > 0;
  return (
    <div
      role={state === "failed" ? "alert" : "status"}
      data-state={state}
      className={cn("grid gap-3 rounded-xl border border-accent-line bg-seashell px-4 py-3.5 text-sm", className)}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span aria-hidden="true" className={cn("grid size-8 shrink-0 place-items-center rounded-full", state === "completed" ? "bg-onyx text-white" : "bg-card text-rusty-spice")}>
          {Icon ? <Icon className="size-4" /> : <Spinner />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{title}</p>
          {line && <p className="text-muted-foreground">{line}</p>}
        </div>
        {action}
      </div>
      {counted ? (
        <div className="flex items-center gap-3">
          <span role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="h-1.5 flex-1 overflow-hidden rounded-full bg-card">
            <span className="block h-full rounded-full bg-crimson-carrot transition-[width]" style={{ width: `${Math.min(100, (progress.done / progress.total) * 100)}%` }} />
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {progress.done} of {progress.total}
          </span>
        </div>
      ) : (
        moving && (
          <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-card">
            <span className="block h-full w-1/3 animate-[progress-slide_1.4s_ease-in-out_infinite] rounded-full bg-crimson-carrot" />
          </span>
        )
      )}
    </div>
  );
}
