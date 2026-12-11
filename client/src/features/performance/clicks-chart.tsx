"use client";

import { useState } from "react";

/** Validated default categorical slots 1 and 2 (dataviz palette), so this week and the previous week stay distinct for CVD. */
const CURRENT = "#257de0";
const PREVIOUS = "#f47230";

type Day = { day: string; clicks: number; previous: number };

/**
 * Daily link clicks this week against the previous 7 days: a line chart on one axis with a legend,
 * end labels, a crosshair tooltip and a table view.
 */
export function ClicksChart({ data }: { data: Day[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const w = 640;
  const h = 220;
  const pad = { l: 36, r: 72, t: 12, b: 28 };
  const max = Math.ceil(Math.max(...data.flatMap((d) => [d.clicks, d.previous])) / 50) * 50;
  const x = (i: number) => pad.l + (i * (w - pad.l - pad.r)) / (data.length - 1);
  const y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const path = (key: "clicks" | "previous") => data.map((d, i) => `${i ? "L" : "M"}${x(i)},${y(d[key])}`).join(" ");
  const ticks = [0, max / 2, max];
  const last = data.length - 1;
  const point = hover === null ? null : data[hover];

  return (
    <figure className="grid gap-3">
      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground" aria-hidden="true">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded" style={{ background: CURRENT }} />
          This week
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded border-t-2 border-dashed" style={{ borderColor: PREVIOUS }} />
          Previous 7 days
        </span>
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Daily link clicks, this week against the previous 7 days. The table below lists every value.">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-border" strokeWidth={1} />
              <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
                {t}
              </text>
            </g>
          ))}
          {data.map((d, i) => (
            <text key={d.day} x={x(i)} y={h - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">
              {d.day}
            </text>
          ))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={h - pad.b} stroke="currentColor" className="text-foreground/30" strokeWidth={1} />}
          <path d={path("previous")} fill="none" stroke={PREVIOUS} strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" />
          <path d={path("clicks")} fill="none" stroke={CURRENT} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {hover !== null &&
            (["previous", "clicks"] as const).map((k) => (
              <circle key={k} cx={x(hover)} cy={y(data[hover][k])} r={4.5} fill={k === "clicks" ? CURRENT : PREVIOUS} stroke="white" strokeWidth={2} />
            ))}
          <text x={x(last) + 8} y={y(data[last].clicks) + 4} className="fill-foreground text-[11px] font-semibold">
            This week
          </text>
          <text x={x(last) + 8} y={y(data[last].previous) + (data[last].previous > data[last].clicks ? -6 : 14)} className="fill-muted-foreground text-[11px]">
            Previous
          </text>
          {data.map((d, i) => (
            <rect
              key={d.day}
              x={x(i) - (w - pad.l - pad.r) / (data.length - 1) / 2}
              y={pad.t}
              width={(w - pad.l - pad.r) / (data.length - 1)}
              height={h - pad.t - pad.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          ))}
        </svg>
        {point && hover !== null && (
          <div
            className="pointer-events-none absolute top-2 rounded-xl bg-foreground px-3 py-2 text-xs text-background shadow-lg"
            style={{ left: `${(x(hover) / w) * 100}%`, transform: hover > last / 2 ? "translateX(calc(-100% - 10px))" : "translateX(10px)" }}
          >
            <p className="font-bold">{point.day}</p>
            <p>This week: {point.clicks} clicks</p>
            <p>Previous: {point.previous} clicks</p>
          </div>
        )}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-bold">Show as a table</summary>
        <table className="mt-2 w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground uppercase">
            <tr>
              <th className="py-1 font-bold">Day</th>
              <th className="py-1 text-right font-bold">This week</th>
              <th className="py-1 text-right font-bold">Previous 7 days</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.day} className="border-t">
                <td className="py-1">{d.day}</td>
                <td className="py-1 text-right tabular-nums">{d.clicks}</td>
                <td className="py-1 text-right tabular-nums">{d.previous}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <figcaption className="text-xs text-muted-foreground">Link clicks reported by Meta for Facebook Feed. The last day may still change.</figcaption>
    </figure>
  );
}
