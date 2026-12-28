"use client";

import { useState } from "react";
import type { PlanOut } from "@/features/shared/api-types";
import { formatMoney, formatRange } from "@/features/shared/format";
import { Eyebrow, SectionTitle } from "@/components/app/page";
import { Card, CardContent } from "@/components/ui/card";

/** One per phase, up to the API's limit of six, so that neighbours in the ring always differ. */
const colors = [
  "var(--onyx)",
  "var(--crimson-carrot)",
  "var(--rusty-spice)",
  "var(--accent-line)",
  "var(--muted-foreground)",
  "var(--input)",
];

/** The timeline and the budget of a plan: two cards that share the chosen phase. */
export function PhaseBreakdown({ brief }: { brief: PlanOut["brief"] }) {
  const [selected, select] = useState(0);
  const { phases, budget } = brief;
  const index = phases[selected] ? selected : 0;
  const current = phases[index];
  const money = (value: number) => formatMoney(value, budget.currency);
  const allocated = phases.reduce((sum, phase) => sum + phase.allocation_minor, 0);
  const share = (amount: number) => (allocated ? (amount / allocated) * 100 : 0);
  const stops = phases.map((_, i) => {
    const before = phases.slice(0, i).reduce((sum, phase) => sum + phase.allocation_minor, 0);
    return `${colors[i % colors.length]} ${share(before)}% ${share(before + phases[i].allocation_minor)}%`;
  });

  return (
    <>
      <Card role="region" aria-labelledby="timing-title">
        <CardContent className="flex flex-1 flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <SectionTitle id="timing-title">Campaign timeline</SectionTitle>
            <span className="text-[13px] text-muted-foreground">{formatRange(brief.starts_on, brief.ends_on)}</span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(144px,1fr))]">
            {phases.map((phase, i) => (
              <button
                type="button"
                key={i}
                aria-pressed={i === index}
                onClick={() => select(i)}
                className="group grid min-w-0 grid-cols-[auto_1fr_auto] items-center gap-2 rounded-xl bg-bright-snow p-3 text-left text-[13px] transition-shadow hover:shadow-[0_0_0_1px_var(--accent-line)] aria-pressed:bg-primary aria-pressed:text-primary-foreground sm:flex sm:flex-col sm:items-start sm:gap-1 sm:p-3.5"
              >
                <span className="text-[11px] font-semibold text-rusty-spice group-aria-pressed:text-accent-line">{String(i + 1).padStart(2, "0")}</span>
                <strong className="min-w-0 font-semibold">{phase.name}</strong>
                <span className="text-xs text-muted-foreground group-aria-pressed:text-seashell sm:mt-auto sm:pt-1">
                  {formatRange(phase.starts_on, phase.ends_on, false)}
                </span>
              </button>
            ))}
          </div>
          {current && (
            <div aria-live="polite" className="flex flex-1 flex-col justify-center gap-1.5 rounded-2xl bg-accent-tint p-[18px]">
              <Eyebrow>
                Phase {String(index + 1).padStart(2, "0")} / {formatRange(current.starts_on, current.ends_on, false)}
              </Eyebrow>
              <h3 className="text-[17px] font-semibold tracking-tight">{current.name}</h3>
              {current.focus && <p className="text-muted-foreground">{current.focus}</p>}
              <p className="mt-1.5 text-[13px] font-semibold">
                {current.ads_per_week} {current.ads_per_week === 1 ? "ad" : "ads"} per week · {money(current.allocation_minor)}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card role="region" aria-labelledby="budget-title">
        <CardContent className="flex flex-1 flex-col gap-5">
          <SectionTitle id="budget-title">Budget allocation</SectionTitle>
          <div className="flex flex-1 flex-wrap items-center gap-[18px]">
            <div
              className="grid size-[100px] shrink-0 place-items-center rounded-full bg-muted"
              style={allocated ? { background: `conic-gradient(${stops.join(",")})` } : undefined}
            >
              <div className="grid size-[72px] place-content-center rounded-full bg-card text-center">
                <strong className="text-[19px] leading-tight font-semibold tracking-tight">{current ? `${Number(share(current.allocation_minor).toFixed(1))}%` : "–"}</strong>
                <span className="text-xs text-muted-foreground">Phase {index + 1}</span>
              </div>
            </div>
            <div className="grid gap-1 text-[13px]">
              <span className="text-muted-foreground">Total planned spend</span>
              <strong className="text-[23px] leading-tight font-semibold tracking-tight">{money(brief.total_minor)}</strong>
              <span className="text-muted-foreground">
                {budget.kind === "daily" ? `${money(budget.amount_minor)} per day` : `${money(Math.round(brief.total_minor / Math.max(brief.days, 1)))} daily average`}
              </span>
            </div>
          </div>
          <div className="divide-y border-t">
            {phases.map((phase, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={i === index}
                onClick={() => select(i)}
                className="flex w-full items-center gap-3 py-3 text-left text-[13px] hover:text-rusty-spice aria-pressed:text-rusty-spice"
              >
                <span className="size-[9px] shrink-0 rounded-full" style={{ background: colors[i % colors.length] }} aria-hidden="true" />
                <span className="min-w-0 flex-1">{phase.name}</span>
                <strong className="font-semibold tabular-nums">{money(phase.allocation_minor)}</strong>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>
    </>
  );
}
