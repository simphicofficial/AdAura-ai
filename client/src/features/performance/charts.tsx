"use client";

import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Line, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTip } from "@/components/ds/chart";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";

/**
 * Performance charts on Recharts, drawn to the design system's chart specs: this period in --chart-1
 * (2 px with a faint area), the previous period in --chart-2 (2 px dashed, no area), solid --chart-grid
 * lines with no vertical gridlines, 11 px muted axis labels, and the ao-ctip tooltip. One y-axis per chart;
 * the trend card has a table view, so no value depends on seeing the line.
 */

export type MetricKey = "clicks" | "impressions" | "spend" | "ctr";

export const metricMeta: Record<MetricKey, { label: string; format: (n: number) => string; short: (n: number) => string }> = {
  clicks: { label: "Link clicks", format: (n) => Math.round(n).toLocaleString("en"), short: (n) => compact(n) },
  impressions: { label: "Impressions", format: (n) => Math.round(n).toLocaleString("en"), short: (n) => compact(n) },
  spend: { label: "Spend", format: (n) => `PKR ${Math.round(n).toLocaleString("en")}`, short: (n) => compact(n) },
  ctr: { label: "CTR", format: (n) => `${n.toFixed(2)}%`, short: (n) => `${n.toFixed(1)}%` },
};

export function compact(n: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

const dayLabel = (iso: string) => new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const longDay = (iso: string) => new Intl.DateTimeFormat("en", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

const axis = { fontSize: 11, fontWeight: 600, fill: "var(--muted-foreground)", fontVariantNumeric: "tabular-nums" } as const;

export type TrendPoint = { date: string; current: number; previous?: number; previousDate?: string };

export function TrendChart({ points, metric, compare, label }: { points: TrendPoint[]; metric: MetricKey; compare: boolean; label: string }) {
  const meta = metricMeta[metric];
  const config = {
    current: { label: "This period", color: "var(--chart-1)" },
    previous: { label: "Previous period", color: "var(--chart-2)" },
  } satisfies ChartConfig;
  const last = points.length - 1;

  return (
    <ChartContainer config={config} className="aspect-auto h-[250px] w-full" role="img" aria-label={label}>
      <ComposedChart data={points} margin={{ top: 22, right: 14, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="fill-current" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.16} />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="0" />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={10} minTickGap={24} tick={axis} tickFormatter={dayLabel} />
        <YAxis tickLine={false} axisLine={false} width={44} tickMargin={8} tick={axis} tickCount={5} tickFormatter={meta.short} />
        <Tooltip
          cursor={{ stroke: "var(--foreground)", strokeOpacity: 0.28, strokeWidth: 1 }}
          content={({ active, payload }) => {
            const p = payload?.[0]?.payload as TrendPoint | undefined;
            if (!active || !p) return null;
            const showPrev = compare && p.previous !== undefined;
            const pct = showPrev && p.previous ? ((p.current - p.previous) / p.previous) * 100 : undefined;
            return (
              <ChartTip
                title={longDay(p.date)}
                rows={[
                  { key: "var(--chart-1)", label: "This period", value: meta.format(p.current) },
                  ...(showPrev ? [{ key: "var(--chart-2)", label: p.previousDate ? `Previous · ${dayLabel(p.previousDate)}` : "Previous period", value: meta.format(p.previous ?? 0) }] : []),
                  ...(pct !== undefined
                    ? [{ label: "Change", value: `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`, divider: true, tone: (metric === "spend" ? undefined : pct >= 0 ? "good" : "bad") as "good" | "bad" | undefined }]
                    : []),
                ]}
              />
            );
          }}
        />
        <Area
          dataKey="current"
          type="monotone"
          stroke="var(--chart-1)"
          strokeWidth={2}
          fill="url(#fill-current)"
          activeDot={{ r: 4.5, strokeWidth: 2, stroke: "#fff", fill: "var(--chart-1)" }}
          dot={(props: { cx?: number; cy?: number; index?: number }) =>
            props.index === last ? (
              <circle key="last" cx={props.cx} cy={props.cy} r={4} fill="var(--chart-1)" stroke="#fff" strokeWidth={2} />
            ) : (
              <g key={props.index} />
            )
          }
          isAnimationActive={false}
        >
          <LabelList
            dataKey="current"
            content={(props) => {
              const { x, y, index, value } = props as { x?: number; y?: number; index?: number; value?: number };
              if (index !== last || x === undefined || y === undefined) return null;
              return (
                <text x={Number(x) - 8} y={Number(y) - 10} textAnchor="end" style={{ ...axis, fill: "var(--foreground)", fontWeight: 800 }}>
                  {meta.short(Number(value))}
                </text>
              );
            }}
          />
        </Area>
        {compare && (
          <Line
            dataKey="previous"
            type="monotone"
            stroke="var(--chart-2)"
            strokeWidth={2}
            strokeDasharray="5 5"
            strokeLinecap="round"
            dot={false}
            activeDot={{ r: 4.5, strokeWidth: 2, stroke: "#fff", fill: "var(--chart-2)" }}
            isAnimationActive={false}
          />
        )}
      </ComposedChart>
    </ChartContainer>
  );
}

/** Average CTR by weekday: bars at 82% strength, the best day full strength and labelled. */
export function WeekdayChart({ items }: { items: { day: string; ctr: number; best: boolean }[] }) {
  const config = { ctr: { label: "Average CTR", color: "var(--chart-1)" } } satisfies ChartConfig;
  const best = items.find((i) => i.best);
  return (
    <ChartContainer
      config={config}
      className="aspect-auto h-[210px] w-full"
      role="img"
      aria-label={`Average click-through rate by weekday${best ? `; highest on ${best.day}, ${best.ctr.toFixed(2)}%` : ""}`}
    >
      <BarChart data={items} margin={{ top: 20, right: 4, left: 0, bottom: 0 }} barCategoryGap="38%">
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="0" />
        <XAxis dataKey="day" tickLine={false} axisLine={{ stroke: "var(--border)" }} tickMargin={8} tick={axis} />
        <YAxis tickLine={false} axisLine={false} width={40} tickMargin={8} tick={axis} tickCount={4} tickFormatter={(v: number) => `${v.toFixed(1)}%`} />
        <Tooltip
          cursor={{ fill: "var(--surface-hover)" }}
          content={({ active, payload }) => {
            const p = payload?.[0]?.payload as (typeof items)[number] | undefined;
            if (!active || !p) return null;
            return <ChartTip className="min-w-[140px]" title={p.day} rows={[{ key: "var(--chart-1)", label: "Average CTR", value: `${p.ctr.toFixed(2)}%` }]} />;
          }}
        />
        <Bar dataKey="ctr" radius={[4, 4, 0, 0]} isAnimationActive={false}>
          {items.map((item) => (
            <Cell key={item.day} fill="var(--chart-1)" fillOpacity={item.best ? 1 : 0.42} />
          ))}
          <LabelList
            dataKey="ctr"
            content={(props) => {
              const { x, y, width, index, value } = props as { x?: number; y?: number; width?: number; index?: number; value?: number };
              if (index === undefined || !items[index]?.best) return null;
              return (
                <text x={Number(x) + Number(width) / 2} y={Number(y) - 8} textAnchor="middle" style={{ ...axis, fill: "var(--foreground)", fontWeight: 800 }}>
                  {Number(value).toFixed(2)}%
                </text>
              );
            }}
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
