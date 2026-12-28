"use client";

import { useState } from "react";
import type { PlanOut } from "@/features/shared/api-types";
import { formatMoney, formatRange } from "@/features/shared/format";

/** One per phase, up to the API's limit of six, so that neighbours in the ring always differ. */
const colors = ["var(--onyx)", "var(--crimson-carrot)", "var(--rusty-spice)", "var(--accent-line)", "var(--muted-foreground)", "var(--input)"];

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
  const number = (i: number) => String(i + 1).padStart(2, "0");

  return (
    <>
      <section aria-labelledby="timing-title" className="pv-box pv-timeline">
        <div className="pv-head">
          <h2 id="timing-title">Campaign timeline</h2>
          <span>{formatRange(brief.starts_on, brief.ends_on, false)}</span>
        </div>
        <div className="pv-strip">
          {phases.map((phase, i) => (
            <button type="button" key={i} aria-pressed={i === index} onClick={() => select(i)} className="pv-segment">
              <b>{number(i)}</b>
              <span>{phase.name}</span>
              <small>{formatRange(phase.starts_on, phase.ends_on, false)}</small>
            </button>
          ))}
        </div>
        {current && (
          <div aria-live="polite" className="pv-detail">
            <span className="pv-label">
              Phase {number(index)} / {formatRange(current.starts_on, current.ends_on, false)}
            </span>
            <h3>{current.name}</h3>
            {current.focus && <p>{current.focus}</p>}
            <strong>
              {current.ads_per_week} {current.ads_per_week === 1 ? "ad" : "ads"} per week · {money(current.allocation_minor)}
            </strong>
          </div>
        )}
      </section>

      <section aria-labelledby="budget-title" className="pv-box pv-budget">
        <h2 id="budget-title">Budget allocation</h2>
        <div className="pv-chart">
          <div className="pv-ring" style={allocated ? { background: `conic-gradient(${stops.join(",")})` } : undefined}>
            <div>
              <strong>{current ? `${Number(share(current.allocation_minor).toFixed(1))}%` : "–"}</strong>
              <small>Phase {index + 1}</small>
            </div>
          </div>
          <div className="pv-breakdown">
            <span>Total planned spend</span>
            <strong>{money(brief.total_minor)}</strong>
            <small>{budget.kind === "daily" ? `${money(budget.amount_minor)} per day` : `${money(Math.round(brief.total_minor / Math.max(brief.days, 1)))} daily average`}</small>
          </div>
        </div>
        <div>
          {phases.map((phase, i) => (
            <button key={i} type="button" aria-pressed={i === index} onClick={() => select(i)} className="pv-legend">
              <span className="pv-dot" style={{ background: colors[i % colors.length] }} aria-hidden="true" />
              <span>{phase.name}</span>
              <strong>{money(phase.allocation_minor)}</strong>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}
