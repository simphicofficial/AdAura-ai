"use client";

import { useState } from "react";
import Link from "next/link";
import { monthCells, monthLabel, shiftMonth } from "@/features/occasions/month";

export function OverviewMonth({ today, occasions }: { today?: string; occasions: { date: string; name: string }[] }) {
  const [month, setMonth] = useState(today?.slice(0, 7));
  const days = month ? monthCells(month) : [];
  return (
    <section className="month box" aria-label="Occasion calendar">
      <div className="subhead">
        <strong role="status">{month ? monthLabel(month) : "Calendar"}</strong>
        {month && <div className="month-nav">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <button type="button" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
        </div>}
      </div>
      {month ? <div className="days">
        {Array.from("MTWTFSS", (day, i) => <small key={i}>{day}</small>)}
        {days.map(({ date, inMonth }, i) => {
          if (!inMonth) return null;
          const events = occasions.filter(event => event.date === date).map(event => event.name);
          return (
            <span key={date} title={events.join(", ") || date} style={{ gridColumnStart: i % 7 + 1 }}
              className={[today === date && "today", events.length > 0 && "event-day"].filter(Boolean).join(" ")}
              aria-current={today === date ? "date" : undefined}>
              {Number(date.slice(-2))}
            </span>
          );
        })}
      </div> : <p>Calendar unavailable.</p>}
      <Link className="text-link" href={month ? "/occasions?month=" + month : "/occasions"}>Open calendar →</Link>
    </section>
  );
}
