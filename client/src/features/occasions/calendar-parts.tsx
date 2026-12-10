import Link from "next/link";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { daysLabel, formatDay } from "@/features/shared/format";
import { monthCells, monthLabel, regionNames } from "./month";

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
    <div className="month">
      <div className="month-head">
        <h2 id="month-title">{label}</h2>
        <span className="status-badge">Today · {formatDay(today)}</span>
        <nav className="month-nav" aria-label="Months">
          <Link className="text-link" href={hrefFor({ month: previous })}>
            Previous month
          </Link>
          <Link className="text-link" href={hrefFor({ month: next })}>
            Next month
          </Link>
        </nav>
      </div>
      <div className="table-scroll">
        <table className="month-grid" aria-label={label}>
          <thead>
            <tr>
              {WEEKDAYS.map((day) => (
                <th key={day} scope="col">
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0].date}>
                {week.map((cell) => {
                  const here = occasions.filter((o) => o.date === cell.date);
                  const isToday = cell.date === today;
                  return (
                    <td key={cell.date} className={cell.inMonth ? undefined : "outside"} aria-current={isToday ? "date" : undefined}>
                      <span className={isToday ? "day today" : "day"}>{Number(cell.date.slice(8))}</span>
                      {here.map((o) => (
                        <Link key={refOf(o)} className={`day-event ${o.custom ? "custom" : "listed"}`} href={hrefFor({ month, selected: refOf(o) })} scroll={false}>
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
      <p className="month-legend">
        <span className="legend custom">Custom occasion</span>
        <span className="legend listed">Listed occasion</span>
      </p>
    </div>
  );
}

/** Looking ahead: every occasion in the window, earliest first, with days remaining (FR-036). */
export function OccasionList({ occasions, hrefFor, selected }: { occasions: OccurrenceOut[]; hrefFor: (p: { selected?: string }) => string; selected?: string }) {
  return (
    <section className="card looking-ahead" aria-labelledby="ahead-title">
      <h2 id="ahead-title">Looking ahead</h2>
      {occasions.length === 0 ? (
        <p>No occasions in this period for this region.</p>
      ) : (
        <ul className="ahead-list">
          {occasions.map((o) => (
            <li key={refOf(o)} className={refOf(o) === selected ? "selected" : undefined}>
              <div>
                <Link className="ahead-name" href={hrefFor({ selected: refOf(o) })} scroll={false}>
                  {o.name}
                </Link>
                <p>
                  {formatDay(o.date)}
                  {o.end_date ? ` – ${formatDay(o.end_date)}` : ""} · {kindLabel(o)}
                  {o.regions.length > 0 ? ` · ${o.regions.map((r) => regionNames[r] ?? r).join(", ")}` : ""}
                </p>
              </div>
              <div className="ahead-meta">
                <span className={`status-badge ${inReminderWindow(o) ? "status-pending" : ""}`}>{daysLabel(o.days_remaining)}</span>
                {inReminderWindow(o) && <span className="reminder-note">In your reminders</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
