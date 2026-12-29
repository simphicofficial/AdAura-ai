"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Line, ComposedChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { dollars } from "@/features/shared/format";

/**
 * Performance charts on Recharts through shadcn's ChartContainer. Colours are the validated
 * categorical slots (--chart-1 violet for "this period", --chart-2 amber dashed for "previous").
 * One y-axis per chart; every chart has a table view or labels so colour is never the only cue.
 */

export type MetricKey = "clicks" | "impressions" | "spend" | "ctr";

export const metricMeta: Record<MetricKey, { label: string; format: (n: number) => string; short: (n: number) => string }> = {
  clicks: { label: "Link clicks", format: (n) => Math.round(n).toLocaleString("en"), short: (n) => compact(n) },
  impressions: { label: "Impressions", format: (n) => Math.round(n).toLocaleString("en"), short: (n) => compact(n) },
  spend: { label: "Spend", format: (n) => dollars(Math.round(n)), short: (n) => compact(n) },
  ctr: { label: "CTR", format: (n) => `${n.toFixed(2)}%`, short: (n) => `${n.toFixed(1)}%` },
};

function compact(n: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

const dayLabel = (iso: string) => new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export type TrendPoint = { date: string; current: number; previous?: number; previousDate?: string };

export function TrendChart({ points, metric, compare }: { points: TrendPoint[]; metric: MetricKey; compare: boolean }) {
  const meta = metricMeta[metric];
  const config = {
    current: { label: "This period", color: "var(--chart-1)" },
    previous: { label: "Previous period", color: "var(--chart-2)" },
  } satisfies ChartConfig;
  const dense = points.length > 31;

  return (
    <ChartContainer config={config} className="aspect-auto h-72 w-full">
      <ComposedChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="fill-current" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-current)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--color-current)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 4" />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          minTickGap={dense ? 28 : 12}
          tickFormatter={dayLabel}
        />
        <YAxis tickLine={false} axisLine={false} width={48} tickMargin={6} tickFormatter={meta.short} />
        <ChartTooltip
          cursor={{ strokeDasharray: "4 4" }}
          content={
            <ChartTooltipContent
              indicator="line"
              labelFormatter={(_, payload) => {
                const p = payload?.[0]?.payload as TrendPoint | undefined;
                return p ? (p.previousDate && compare ? `${dayLabel(p.date)} vs ${dayLabel(p.previousDate)}` : dayLabel(p.date)) : "";
              }}
              formatter={(value, name) => (
                <span className="flex w-full items-center justify-between gap-4">
                  <span className="text-muted-foreground">{config[name as keyof typeof config]?.label}</span>
                  <span className="font-mono font-bold text-foreground tabular-nums">{meta.format(Number(value))}</span>
                </span>
              )}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} verticalAlign="top" height={32} />
        <Area dataKey="current" type="monotone" stroke="var(--color-current)" strokeWidth={2.25} fill="url(#fill-current)" activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--card)" }} />
        {compare && (
          <Line dataKey="previous" type="monotone" stroke="var(--color-previous)" strokeWidth={2} strokeDasharray="6 5" dot={false} activeDot={{ r: 4 }} />
        )}
      </ComposedChart>
    </ChartContainer>
  );
}

export function Sparkline({ values, color = "var(--chart-1)", id }: { values: number[]; color?: string; id: string }) {
  const data = values.map((v, i) => ({ i, v }));
  return (
    <ChartContainer config={{ v: { label: "Value", color } }} className="aspect-auto h-10 w-full" aria-hidden="true">
      <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
        <defs>
          <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.25} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area dataKey="v" type="monotone" stroke={color} strokeWidth={1.75} fill={`url(#spark-${id})`} isAnimationActive={false} dot={false} />
      </AreaChart>
    </ChartContainer>
  );
}

const adColors = ["var(--chart-1)", "var(--chart-3)", "var(--chart-4)"];

/** One horizontal bar per ad for the chosen measure, each bar labelled with its value. */
export function AdBars({ items, format }: { items: { name: string; value: number }[]; format: (n: number) => string }) {
  const config = { value: { label: "Value", color: "var(--chart-1)" } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto w-full" style={{ height: `${Math.max(3, items.length) * 52 + 16}px` }}>
      <BarChart data={items} layout="vertical" margin={{ top: 0, right: 72, left: 0, bottom: 0 }} barCategoryGap={10}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} width={128} tick={{ fill: "var(--foreground)", fontWeight: 700 }} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent hideIndicator formatter={(v) => <span className="font-mono font-bold">{format(Number(v))}</span>} />} />
        <Bar dataKey="value" radius={[0, 8, 8, 0]}>
          {items.map((_, i) => (
            <Cell key={i} fill={adColors[i % adColors.length]} />
          ))}
          <LabelList dataKey="value" position="right" offset={8} className="fill-foreground font-bold" formatter={(v: unknown) => format(Number(v))} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

/** Average CTR by weekday: when people click most. */
export function WeekdayChart({ items }: { items: { day: string; ctr: number; best: boolean }[] }) {
  const config = { ctr: { label: "Average CTR", color: "var(--chart-1)" } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-56 w-full">
      <BarChart data={items} margin={{ top: 22, right: 4, left: 4, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 4" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis hide domain={[0, "dataMax + 0.4"]} />
        <ChartTooltip cursor={{ fill: "var(--muted)" }} content={<ChartTooltipContent formatter={(v) => <span className="font-mono font-bold">{Number(v).toFixed(2)}% CTR</span>} />} />
        <Bar dataKey="ctr" radius={[8, 8, 0, 0]}>
          {items.map((item) => (
            <Cell key={item.day} fill={item.best ? "var(--chart-1)" : "color-mix(in srgb, var(--chart-1) 35%, var(--card))"} />
          ))}
          <LabelList dataKey="ctr" position="top" className="fill-foreground text-[0.7rem] font-bold" formatter={(v: unknown) => `${Number(v).toFixed(1)}%`} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
