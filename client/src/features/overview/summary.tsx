"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { monthCells, monthLabel, shiftMonth } from "@/features/occasions/month";

export function OverviewMonth({ today, dates }: { today: string; dates: string[] }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const marked = new Set(dates);
  return (
    <section className="grid min-w-0 content-between gap-3 rounded-[20px] bg-card p-4 shadow-card" aria-label="Occasion calendar">
      <div className="flex items-center justify-between gap-1">
        <h2 className="font-semibold tracking-tight" aria-live="polite">{monthLabel(month)}</h2>
        <div className="flex gap-1">
          <Button type="button" size="icon" variant="outline" className="size-8 rounded-full" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft /></Button>
          <Button type="button" size="icon" variant="outline" className="size-8 rounded-full" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight /></Button>
        </div>
      </div>
      <div className="grid grid-cols-7 justify-items-center gap-y-1 text-xs">
        {["Mo","Tu","We","Th","Fr","Sa","Su"].map(day => <span key={day} className="pb-1 text-muted-foreground">{day}</span>)}
        {monthCells(month).map(({date, inMonth}) => (
          <time key={date} dateTime={date} aria-current={date === today ? "date" : undefined}
            className={"grid size-7 place-items-center rounded-full aria-[current=date]:bg-onyx aria-[current=date]:text-white " + (marked.has(date) ? "bg-seashell text-rusty-spice" : inMonth ? "" : "text-muted-foreground")}>
            {Number(date.slice(-2))}
          </time>
        ))}
      </div>
      <Link className="inline-flex items-center gap-2 text-sm font-medium text-rusty-spice" href={"/occasions?month=" + month}>Open calendar <ArrowRight size={15} /></Link>
    </section>
  );
}
