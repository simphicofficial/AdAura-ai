import Link from "next/link";
import { CheckIcon, type AppIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * The prototype's step bar (`.stp`): done steps carry a tick, the current one is an onyx pill, later ones
 * are quiet. Below about 48 rem only the current step shows its label; the others stay for screen readers.
 */
export type Step = {
  key: string;
  title: string;
  state: "done" | "current" | "upcoming" | (string & {});
  icon: AppIcon;
  /** Omit for a step that cannot be opened. */
  href?: string;
  explanation?: string;
};

export function Stepper({ steps, label, className }: { steps: Step[]; label: string; className?: string }) {
  return (
    <div className={cn("@container/steps min-w-0", className)}>
      <ol aria-label={label} className="flex items-center justify-between gap-1 overflow-x-auto rounded-pill bg-bright-snow p-1.5">
        {steps.map((step, index) => {
          const done = step.state === "done";
          const current = step.state === "current";
          const Icon = step.icon;
          const body = (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full",
                  done && "bg-seashell text-rusty-spice shadow-[inset_0_0_0_1px_var(--accent-line)]",
                  current && "bg-crimson-carrot text-white",
                )}
              >
                {done ? <CheckIcon className="size-3.5" strokeWidth={2.4} /> : <Icon className="size-3.5" />}
              </span>
              <span className={cn(!current && "sr-only @3xl/steps:not-sr-only")}>{step.title}</span>
              <span className="sr-only">
                {done ? " (done)" : current ? " (current step)" : " (upcoming)"}
                {step.explanation ? `. ${step.explanation}` : ""}
              </span>
            </>
          );
          const pill = cn(
            "flex min-h-9 items-center gap-2 rounded-pill py-1.5 pr-3 pl-1.5 text-[13px] font-medium whitespace-nowrap",
            current ? "bg-onyx font-semibold text-white" : "text-muted-foreground",
          );
          return (
            <li key={step.key} aria-current={current ? "step" : undefined} className="relative flex items-center gap-1">
              {index > 0 && <span aria-hidden="true" className={cn("h-0.5 w-3 shrink-0 rounded-full @3xl/steps:w-4", done || current ? "bg-accent-line" : "bg-border")} />}
              {step.href ? (
                <Link href={step.href} className={cn(pill, "transition-colors", !current && "hover:bg-card hover:text-foreground")}>
                  {body}
                </Link>
              ) : (
                <span className={pill}>{body}</span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
