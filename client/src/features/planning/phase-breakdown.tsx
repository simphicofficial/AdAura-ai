"use client";

import { useState, type ReactNode } from "react";
import type { PlanOut } from "@/features/shared/api-types";
import { formatDay, formatMoney } from "@/features/shared/format";
import { Eyebrow, SectionTitle } from "@/components/app/page";
import { Card, CardContent } from "@/components/ui/card";

const colors = ["var(--onyx)", "var(--crimson-carrot)", "var(--rusty-spice)"];

export function PhaseBreakdown({ phases, total, currency, dates, children }: {
  phases: PlanOut["brief"]["phases"];
  total: number;
  currency: PlanOut["brief"]["budget"]["currency"];
  dates: string;
  children: [ReactNode, ReactNode];
}) {
  const [selected, select] = useState(0);
  const index = phases[selected] ? selected : 0;
  const current = phases[index];
  const money = (value: number) => formatMoney(value, currency);
  const allocated = phases.reduce((sum, p) => sum + p.allocation_minor, 0);
  const share = (amount: number) => allocated ? (amount / allocated) * 100 : 0;
  let cursor = 0;
  const stops = phases.map((phase, i) => {
    const start = cursor;
    cursor += share(phase.allocation_minor);
    return colors[i % colors.length] + " " + start + "% " + cursor + "%";
  });
  return (
    <div className="grid min-w-0 items-start gap-5 min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
      <div className="grid min-w-0 gap-5">
        <Card role="region" aria-labelledby="timing-title">
          <CardContent className="grid gap-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionTitle id="timing-title">Campaign timeline</SectionTitle>
              <span className="text-xs text-muted-foreground">{dates}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(144px,1fr))]">
              {phases.map((phase, i) => (
                <button type="button" key={i} aria-pressed={i === index} onClick={() => select(i)}
                  className="grid content-start gap-1 rounded-xl bg-bright-snow p-3 text-left text-[13px] aria-pressed:bg-primary aria-pressed:text-primary-foreground">
                  <span className={i === index ? "text-[#ffac88]" : "text-rusty-spice"}>{String(i + 1).padStart(2, "0")}</span>
                  <strong>{phase.name}</strong>
                  <span className="text-xs">{formatDay(phase.starts_on)} - {formatDay(phase.ends_on)}</span>
                </button>
              ))}
            </div>
            {current && <div aria-live="polite" className="grid gap-2 rounded-2xl bg-seashell/60 p-4">
              <Eyebrow>Timing and narrative</Eyebrow>
              <strong>{formatDay(current.starts_on)} &middot; {current.name}</strong>
              <p className="text-muted-foreground">{current.focus}</p>
              <p className="font-medium">{current.ads_per_week} ads per week &middot; {money(current.allocation_minor)}</p>
            </div>}
            <ol className="divide-y">
              {phases.map((phase, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2 py-3">
                  <span>{phase.name} &middot; {phase.ads_per_week} ads per week</span>
                  <strong>{money(phase.allocation_minor)}</strong>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
        {children[0]}
      </div>
      <div className="grid min-w-0 gap-5">
        <Card role="region" aria-labelledby="budget-title">
          <CardContent className="grid gap-5">
            <SectionTitle id="budget-title">Budget allocation</SectionTitle>
            <div className="flex flex-wrap items-center gap-4">
              <div className="grid size-24 place-items-center rounded-full bg-muted" style={allocated ? {background: "conic-gradient(" + stops.join(",") + ")"} : undefined}>
                <span className="grid size-[70px] place-items-center rounded-full bg-card font-semibold">{current && allocated ? share(current.allocation_minor).toFixed(1) + "%" : "-"}</span>
              </div>
              <div className="grid gap-1"><span className="text-muted-foreground">Total planned spend</span><strong className="text-xl">{money(total)}</strong></div>
            </div>
            <div className="divide-y border-t">
              {phases.map((phase, i) => (
                <button key={i} type="button" aria-pressed={i === index} onClick={() => select(i)} className="flex w-full items-center gap-2 py-3 text-left text-[13px] aria-pressed:text-rusty-spice">
                  <span className="size-2 shrink-0 rounded-full" style={{background: colors[i % colors.length]}} />
                  <span className="flex-1">{phase.name}</span><strong>{money(phase.allocation_minor)}</strong>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
        {children[1]}
      </div>
    </div>
  );
}
