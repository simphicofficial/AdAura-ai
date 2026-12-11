import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Says plainly that a screen shows sample data because its API is not connected yet.
 * `states` lets a reviewer open the screen's other designed states (empty, failed, read-only…).
 */
export function PreviewNotice({
  states,
  current,
  className,
}: {
  states?: { id: string; label: string; href: string }[];
  current?: string;
  className?: string;
}) {
  return (
    <aside
      aria-label="Design preview"
      className={cn("mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border-2 border-dashed border-foreground/15 px-4 py-2.5 text-sm", className)}
    >
      <span className="inline-flex h-6 items-center rounded-full bg-foreground px-2.5 text-[0.6875rem] font-bold tracking-wide text-background uppercase">
        Preview
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">
        Sample data. This screen is not connected to AdAura&apos;s backend yet, so nothing here is saved or charged.
      </p>
      {states && states.length > 0 && (
        <nav aria-label="Preview states" className="flex flex-wrap gap-1">
          {states.map((state) => (
            <Link
              key={state.id}
              href={state.href}
              aria-current={state.id === current ? "page" : undefined}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-bold",
                state.id === current ? "bg-sun text-foreground" : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {state.label}
            </Link>
          ))}
        </nav>
      )}
    </aside>
  );
}

/** The price of a billable action, shown beside its button before the click. */
export function CostTag({ credits, className }: { credits: number; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full bg-sun-soft whitespace-nowrap px-2.5 text-xs font-bold text-foreground", className)}>
      {credits === 0 ? "Free" : `${credits} ${credits === 1 ? "credit" : "credits"}`}
    </span>
  );
}

/** A score from 1 to 10 as a small chip; colour follows the band and the number is always shown. */
export function ScoreChip({ score, className }: { score: number; className?: string }) {
  const tone = score >= 8 ? "bg-stage-live text-stage-live-ink" : score >= 6 ? "bg-stage-creative text-stage-creative-ink" : "bg-stage-approval text-stage-approval-ink";
  return (
    <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-xs font-bold tabular-nums", tone, className)}>
      {score} / 10
    </span>
  );
}
