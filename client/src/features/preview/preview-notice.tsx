import { PreviewMenu } from "./preview-menu";
import { cn } from "@/lib/utils";

/**
 * A small marker that a screen is a preview because its part of Meta is not connected yet.
 * `states` opens the screen's other designed states (empty, failed, read-only…) from a menu.
 */
export function PreviewNotice({
  states,
  current,
  note,
  className,
}: {
  states?: { id: string; label: string; href: string }[];
  current?: string;
  /** What the visitor should know, when it is not "sample data". */
  note?: string;
  className?: string;
}) {
  return (
    <aside aria-label="Design preview" className={cn("mb-5 flex justify-end", className)}>
      <PreviewMenu states={states} current={current} note={note} />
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
