import Link from "next/link";
import { SectionTitle, StatusBadge } from "@/components/app/page";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { daysLabel, formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import { regionNames } from "./month";

export const REMINDER_DAYS = 14;

export const refOf = (o: OccurrenceOut) => `${o.occasion_id}|${o.occurrence}`;

export function kindLabel(o: OccurrenceOut): string {
  switch (o.source) {
    case "custom":
      return "Your custom occasion";
    case "estimate":
      return "Lunar occasion · estimated date";
    case "override":
      return "Lunar occasion · your planning date";
    case "season":
      return "Seasonal";
    default:
      return "Fixed date";
  }
}

/** Upcoming or today, and within the 14-day window the reminder scan uses (FR-038). */
export function inReminderWindow(o: OccurrenceOut): boolean {
  return (o.status === "upcoming" || o.status === "today") && o.days_remaining >= 0 && o.days_remaining <= REMINDER_DAYS;
}

/** Looking ahead: every occasion in the window, earliest first, with days remaining (FR-036). */
export function OccasionList({ occasions, hrefFor, selected }: { occasions: OccurrenceOut[]; hrefFor: (p: { selected?: string }) => string; selected?: string }) {
  return (
    <Card role="region" aria-labelledby="ahead-title" className="gap-0 pb-0">
      <CardHeader className="border-b pb-4">
        <SectionTitle id="ahead-title">Looking ahead</SectionTitle>
      </CardHeader>
      {occasions.length === 0 ? (
        <CardContent className="py-6">
          <p className="text-sm text-muted-foreground">No occasions in this period for this region.</p>
        </CardContent>
      ) : (
        <ul className="divide-y">
          {occasions.map((o) => {
            const current = refOf(o) === selected;
            return (
              <li
                key={refOf(o)}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-3 px-(--card-spacing) py-3.5 [--card-spacing:--spacing(5)]",
                  current && "bg-accent/60 shadow-[inset_3px_0_0_var(--primary)]",
                )}
              >
                <div className="min-w-0">
                  <Link className="font-medium hover:text-primary hover:underline" href={hrefFor({ selected: refOf(o) })} scroll={false}>
                    {o.name}
                  </Link>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatDay(o.date)}
                    {o.end_date ? ` – ${formatDay(o.end_date)}` : ""} · {kindLabel(o)}
                    {o.regions.length > 0 ? ` · ${o.regions.map((r) => regionNames[r] ?? r).join(", ")}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {inReminderWindow(o) && <span className="text-xs font-medium text-warning">In your reminders</span>}
                  <StatusBadge status={inReminderWindow(o) ? "pending" : "draft"}>{daysLabel(o.days_remaining)}</StatusBadge>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
