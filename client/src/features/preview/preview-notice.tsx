import { PreviewMenu } from "./preview-menu";
import { cn } from "@/lib/utils";

/**
 * A small marker that a screen shows sample data because its API is not connected yet.
 * `states` opens the screen's other designed states (empty, failed, read-only…) from a menu.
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
    <aside aria-label="Design preview" className={cn("mb-5 flex justify-end", className)}>
      <PreviewMenu states={states} current={current} />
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
