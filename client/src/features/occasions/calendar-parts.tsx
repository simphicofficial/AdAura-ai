import Link from "next/link";
import { SectionTitle, StatusBadge } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { daysLabel, formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import { monthCells, monthLabel, regionNames } from "./month";
import { ChevronIcon } from "@/components/icons";

export const REMINDER_DAYS = 14;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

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

type GridProps = {
  month: string;
  today: string;
  occasions: OccurrenceOut[];
  hrefFor: (params: { month?: string; selected?: string }) => string;
  previous: string;
  next: string;
};

/** A Monday-first month with each occasion written in its date cell (FR-033). */
export function MonthGrid({ month, today, occasions, hrefFor, previous, next }: GridProps) {
  const cells = monthCells(month);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const label = monthLabel(month);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <SectionTitle id="month-title" className="text-lg">
          {label}
        </SectionTitle>
        <Badge variant="muted">Today · {formatDay(today)}</Badge>
        <nav className="ml-auto flex items-center gap-1" aria-label="Months">
          <Button asChild variant="outline" size="sm">
            <Link href={hrefFor({ month: previous })}>
              <ChevronIcon className="rotate-90" />
              Previous month
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={hrefFor({ month: next })}>
              Next month
              <ChevronIcon className="-rotate-90" />
            </Link>
          </Button>
        </nav>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[36rem] table-fixed border-collapse text-sm" aria-label={label}>
          <thead>
            <tr>
              {WEEKDAYS.map((day) => (
                <th key={day} scope="col" className="border-b bg-muted/60 px-2 py-2 text-left text-xs font-medium text-muted-foreground">
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0].date} className="border-b last:border-b-0">
                {week.map((cell) => {
                  const here = occasions.filter((o) => o.date === cell.date);
                  const isToday = cell.date === today;
                  return (
                    <td
                      key={cell.date}
                      aria-current={isToday ? "date" : undefined}
                      className={cn(
                        "h-24 border-r p-1.5 align-top last:border-r-0",
                        !cell.inMonth && "bg-muted/40 text-muted-foreground/60",
                        isToday && "bg-accent/50",
                      )}
                    >
                      <span
                        className={cn(
                          "inline-grid size-6 place-items-center rounded-full text-xs font-medium",
                          isToday && "bg-primary font-semibold text-primary-foreground",
                        )}
                      >
                        {Number(cell.date.slice(8))}
                      </span>
                      {here.map((o) => (
                        <Link
                          key={refOf(o)}
                          className={cn(
                            "mt-1 block truncate rounded-md border-l-2 px-1.5 py-1 text-xs font-medium transition-colors",
                            o.custom
                              ? "border-warning bg-warning-soft text-warning hover:bg-warning-soft/70"
                              : "border-primary bg-accent text-accent-foreground hover:bg-accent/70",
                          )}
                          href={hrefFor({ month, selected: refOf(o) })}
                          scroll={false}
                        >
                          {o.name}
                        </Link>
                      ))}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-warning" aria-hidden="true" />
          Custom occasion
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-primary" aria-hidden="true" />
          Listed occasion
        </span>
      </p>
    </div>
  );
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
