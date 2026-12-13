import type { CSSProperties, ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { IconTile, type StageFamily } from "@/components/app/sunny";
import type { AppIcon } from "@/components/icons";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * AdAura surfaces (Agent OS theme, design.md): the reusable card shapes every screen builds from.
 * AutoGrid fits as many columns as the available width allows, so layouts never break.
 */

export function AutoGrid({
  min = "16rem",
  className,
  style,
  children,
  as: Tag = "div",
  fit = false,
  ...rest
}: {
  /** Stretch the items to fill the row instead of keeping empty column slots. */
  fit?: boolean;
  min?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  as?: "div" | "section" | "ul";
} & Record<`aria-${string}`, string | undefined>) {
  return (
    <Tag
      className={cn("grid gap-4 *:min-w-0", fit ? "[grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--grid-min)),1fr))]" : "[grid-template-columns:repeat(auto-fill,minmax(min(100%,var(--grid-min)),1fr))]", className)}
      style={{ "--grid-min": min, ...style } as CSSProperties}
      {...rest}
    >
      {children}
    </Tag>
  );
}

type Tone = StageFamily | "neutral" | "sun" | "dark";

/** A card with an icon tile, a title, an optional description and a right-aligned action. */
export function SectionCard({
  icon,
  tone = "neutral",
  title,
  titleId,
  description,
  action,
  footer,
  children,
  flush = false,
  variant = "default",
  className,
  contentClassName,
  role = "region",
}: {
  icon?: AppIcon;
  tone?: Tone;
  title: ReactNode;
  titleId: string;
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  /** Let the content (a table, a chart) run edge to edge. */
  flush?: boolean;
  variant?: "default" | "muted" | "panel";
  className?: string;
  contentClassName?: string;
  role?: string;
}) {
  const dark = variant === "panel";
  return (
    <Card role={role} aria-labelledby={titleId} variant={variant} className={cn("min-w-0", flush && "pb-0", footer && "pb-0", className)}>
      <CardHeader className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-[12rem] flex-1 items-start gap-3">
          {icon && <IconTile icon={icon} tone={dark ? "sun" : tone} />}
          <div className="min-w-0 space-y-0.5">
            <h2 id={titleId} className={cn("text-[1.0625rem] leading-snug font-extrabold tracking-tight", dark && "text-panel-foreground")}>
              {title}
            </h2>
            {description && <p className={cn("text-sm", dark ? "text-panel-muted" : "text-muted-foreground")}>{description}</p>}
          </div>
        </div>
        {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
      </CardHeader>
      {children !== undefined && <CardContent className={cn("flex-1", flush && "px-0", contentClassName)}>{children}</CardContent>}
      {footer && <CardFooter className="flex-wrap gap-2">{footer}</CardFooter>}
    </Card>
  );
}

const statTones: Record<Tone, string> = {
  neutral: "bg-card",
  sun: "bg-sun-soft",
  dark: "bg-panel text-panel-foreground",
  brief: "bg-card",
  approval: "bg-card",
  creative: "bg-card",
  live: "bg-card",
};

export type Delta = { label: string; direction: "up" | "down" | "flat"; /** Whether this direction is good news. */ good?: boolean };

/** A headline number with its label, an optional change against the previous period and a hint. */
export function StatCard({
  icon,
  tone = "neutral",
  label,
  value,
  delta,
  hint,
  children,
  className,
}: {
  icon?: AppIcon;
  tone?: Tone;
  label: ReactNode;
  value: ReactNode;
  delta?: Delta;
  hint?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const dark = tone === "dark";
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-2xl border p-4 shadow-card md:p-5",
        dark ? "border-panel-border" : "border-border",
        statTones[tone],
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        {icon && <IconTile icon={icon} tone={dark ? "sun" : tone} className="size-8 rounded-lg [&_svg]:size-4" />}
        <p className={cn("min-w-0 truncate text-sm font-bold", dark ? "text-panel-muted" : "text-muted-foreground")}>{label}</p>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <p className="text-[1.75rem] leading-none font-extrabold tracking-tight tabular-nums">{value}</p>
        {delta && <DeltaPill delta={delta} />}
      </div>
      {hint && <p className={cn("truncate text-xs", dark ? "text-panel-muted" : "text-muted-foreground")}>{hint}</p>}
      {children}
    </div>
  );
}

export function DeltaPill({ delta, className }: { delta: Delta; className?: string }) {
  const Icon = delta.direction === "up" ? ArrowUpRight : delta.direction === "down" ? ArrowDownRight : Minus;
  const tone = delta.direction === "flat" || delta.good === undefined ? "bg-surface-muted text-ink-2" : delta.good ? "bg-mint-soft text-mint-ink" : "bg-rose-soft text-rose-ink";
  return (
    <span className={cn("inline-flex h-[22px] shrink-0 items-center gap-[3px] rounded-full px-[7px] text-[11.5px] font-extrabold whitespace-nowrap tabular-nums", tone, className)}>
      <Icon className="size-3" strokeWidth={2.4} aria-hidden="true" />
      {delta.label}
    </span>
  );
}

/** A small labelled value used inside cards: label over value. */
export function MiniStat({ label, value, className }: { label: ReactNode; value: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-xl border border-border bg-muted/70 px-3.5 py-3", className)}>
      <p className="truncate text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-base font-extrabold tabular-nums">{value}</p>
    </div>
  );
}
