"use client";

import type { ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/**
 * Chart pieces from the AdAura Agent OS design system ("LineChart", "BarChart", "RankedBars", "StatCard"):
 * the small segmented control, the legend row with totals, the tooltip card, the sparkline, ranked bars
 * and the meter. Colours come from the chart tokens; text always stays in the text inks.
 */

/** ao-seg--sm: a single choice as a small segmented control (radio semantics, arrow keys move). */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  items,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  items: { value: T; label: ReactNode; ariaLabel?: string }[];
  className?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      aria-label={label}
      spacing={1}
      className={cn("shrink-0 gap-1 rounded-lg bg-surface-muted p-[3px]", className)}
    >
      {items.map((item) => (
        <ToggleGroupItem
          key={item.value}
          value={item.value}
          aria-label={item.ariaLabel}
          className="h-7 min-w-0 rounded-md px-2.5 text-[12.5px] font-bold text-muted-foreground hover:bg-transparent hover:text-foreground focus-visible:ring-0 data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-[0_1px_3px_rgb(27_24_48/0.12),0_0_0_1px_var(--border)] data-[state=on]:[&_svg]:text-violet"
        >
          {item.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** ao-tbtn: a quiet 32 px toolbar button with a hairline ring. */
export const toolButtonClass =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-card px-2.5 text-[12.5px] font-bold whitespace-nowrap text-ink-2 shadow-[inset_0_0_0_1px_var(--border)] hover:bg-surface-sunken hover:text-foreground [&_svg]:size-[15px] [&_svg]:text-muted-foreground";

/** One legend key: a line (solid or dashed) or a swatch, the series name and an optional total. */
export function LegendItem({ color, mark = "line", label, value }: { color: string; mark?: "line" | "dash" | "swatch"; label: ReactNode; value?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap" style={{ color }}>
      {mark === "swatch" ? (
        <span className="size-2.5 shrink-0 rounded-[3px] bg-current" aria-hidden="true" />
      ) : (
        <span className={cn("w-[18px] rounded-[2px] border-t-[2.5px] border-current", mark === "dash" && "border-dashed")} aria-hidden="true" />
      )}
      <span className="text-ink-2">{label}</span>
      {value !== undefined && <span className="font-extrabold text-foreground tabular-nums">{value}</span>}
    </span>
  );
}

export function Legend({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-w-0 items-center gap-[18px] overflow-hidden text-[12.5px] font-bold whitespace-nowrap", className)}>{children}</div>;
}

/** ao-ctip: the chart tooltip card. */
export function ChartTip({ title, rows, className }: { title: ReactNode; rows: { key?: string; label: ReactNode; value: ReactNode; divider?: boolean; tone?: "good" | "bad" }[]; className?: string }) {
  return (
    <div className={cn("min-w-[168px] rounded-xl bg-card px-3 py-2.5 text-[12.5px] whitespace-nowrap shadow-pop", className)}>
      <div className="mb-1.5 text-[11.5px] font-extrabold text-muted-foreground">{title}</div>
      {rows.map((row, i) => (
        <div key={i} className={cn("flex min-h-[22px] items-center gap-2 font-semibold text-ink-2", row.divider && "mt-1 border-t border-line-soft pt-1")}>
          {row.key && <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: row.key }} aria-hidden="true" />}
          {row.label}
          <b className={cn("ml-auto pl-4 font-extrabold text-foreground tabular-nums", row.tone === "good" && "text-mint-ink", row.tone === "bad" && "text-rose-ink")}>{row.value}</b>
        </div>
      ))}
    </div>
  );
}

/** ao-spark: full width, 30 px, a 2 px line with no axes or dots. */
export function Sparkline({ values, color = "var(--chart-1)", className }: { values: number[]; color?: string; className?: string }) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const n = values.length;
  const points = values.map((v, i) => `${n > 1 ? (i * 200) / (n - 1) : 100},${(26 - ((v - lo) / (hi - lo || 1)) * 22).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 200 30" preserveAspectRatio="none" aria-hidden="true" className={cn("block h-[30px] w-full overflow-visible", className)}>
      <polyline points={points} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** ao-rank: one measure across items, largest first; names truncate, values never wrap. */
export function RankedBars({ items, format, label }: { items: { name: string; meta?: string; value: number }[]; format: (n: number) => string; label: string }) {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const top = sorted[0]?.value || 1;
  return (
    <ol className="flex flex-col gap-1" aria-label={label}>
      {sorted.map((item) => (
        <li
          key={item.name}
          title={item.meta ? `${item.name} · ${item.meta}` : item.name}
          className="-mx-2 grid min-h-9 grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-3.5 rounded-[10px] px-2 hover:bg-surface-hover"
        >
          <span className="truncate text-[13px] font-bold">{item.name}</span>
          <span className="h-2.5 overflow-hidden rounded-r bg-surface-muted" aria-hidden="true">
            <span className="block h-full rounded-r bg-chart-1" style={{ width: `${Math.max(2, (item.value / top) * 100)}%` }} />
          </span>
          <span className="min-w-14 text-right text-[13px] font-extrabold whitespace-nowrap tabular-nums">{format(item.value)}</span>
        </li>
      ))}
    </ol>
  );
}

/** ao-meter: an 8 px progress track. */
export function Meter({ value, tone = "violet", className }: { value: number; tone?: "violet" | "mint" | "sun" | "rose"; className?: string }) {
  const fill = { violet: "bg-[linear-gradient(90deg,var(--violet),var(--violet-2))]", mint: "bg-mint", sun: "bg-sun", rose: "bg-rose" }[tone];
  return (
    <span className={cn("block h-2 overflow-hidden rounded-[9px] bg-[#eeebf6]", className)} aria-hidden="true">
      <span className={cn("block h-full rounded-[9px]", fill)} style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </span>
  );
}
