import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { AppIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * A figure that may not exist yet. Zero is a real value and prints as 0; a missing value says so, and an
 * estimate is always labelled, so the three can never be mistaken for one another.
 */
export type Figure = { value: NonNullable<ReactNode>; estimated?: boolean } | { value: null; reason?: string };

export function FigureValue({ figure, className }: { figure: Figure; className?: string }) {
  if (figure.value === null) {
    return <span className={cn("text-base font-medium tracking-normal text-muted-foreground", className)}>{figure.reason ?? "Not available"}</span>;
  }
  return (
    <span className={cn("inline-flex flex-wrap items-baseline gap-x-2 tabular-nums", className)}>
      <span className="whitespace-nowrap">{figure.value}</span>
      {figure.estimated && <span className="text-xs font-medium tracking-normal text-muted-foreground">Estimated</span>}
    </span>
  );
}

/** The prototype's row of figures: one card, thin dividers, an optional icon on the right of each. */
export function MetricStrip({ items, label }: { label: string; items: { label: string; figure: Figure; note?: ReactNode; icon?: AppIcon }[] }) {
  return (
    <div className="@container/metrics">
      <dl aria-label={label} className="ds-surface grid gap-px overflow-hidden rounded-2xl bg-border @lg/metrics:grid-cols-2 @4xl/metrics:auto-cols-fr @4xl/metrics:grid-flow-col @4xl/metrics:grid-cols-none">
        {items.map(({ label: name, figure, note, icon: Icon }) => (
          <div key={name} className="flex min-w-0 items-center justify-between gap-3 bg-card px-5 py-5">
            <div className="min-w-0">
              <dt className="truncate text-sm text-muted-foreground">{name}</dt>
              <dd className="mt-1 text-[28px] leading-9 font-semibold tracking-[-0.04em]">
                <FigureValue figure={figure} />
              </dd>
              {note && <dd className="truncate text-[13px] text-muted-foreground">{note}</dd>}
            </div>
            {Icon && (
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-seashell text-rusty-spice">
                <Icon className="size-[18px]" />
              </span>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Previous and next links for a server-paged list, so it works without JavaScript. */
export function Pagination({ page, pages, hrefFor, label = "Pages" }: { page: number; pages: number; hrefFor: (page: number) => string; label?: string }) {
  if (pages <= 1) return null;
  const step = (to: number, text: string, icon: ReactNode) =>
    to < 1 || to > pages ? (
      <Button variant="outline" size="icon-sm" disabled aria-label={text}>
        {icon}
      </Button>
    ) : (
      <Button asChild variant="outline" size="icon-sm">
        <Link href={hrefFor(to)} scroll={false} aria-label={text}>
          {icon}
        </Link>
      </Button>
    );
  return (
    <nav aria-label={label} className="flex items-center gap-2 text-[13px] text-muted-foreground">
      {step(page - 1, "Previous page", <ChevronLeft aria-hidden="true" />)}
      <span className="tabular-nums">
        Page {page} of {pages}
      </span>
      {step(page + 1, "Next page", <ChevronRight aria-hidden="true" />)}
    </nav>
  );
}
