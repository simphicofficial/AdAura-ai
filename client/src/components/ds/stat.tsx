import type { ReactNode } from "react";
import { IconTile } from "@/components/app/sunny";
import type { AppIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import type { CardTone } from "./card";

/**
 * A KPI tile (design system "StatCard"): icon and label, one large value with an optional delta,
 * one comparison line, and a sparkline or a single action pinned to the bottom so a row of tiles lines up.
 */
export function StatTile({
  icon,
  tone = "neutral",
  label,
  value,
  delta,
  foot,
  children,
  className,
}: {
  icon: AppIcon;
  tone?: CardTone;
  label: ReactNode;
  value: ReactNode;
  delta?: ReactNode;
  foot?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("ds-surface flex h-full min-w-0 flex-col gap-2 rounded-2xl px-[22px] py-5", className)}>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <p className="min-w-0 truncate text-sm text-muted-foreground">{label}</p>
        <IconTile icon={icon} tone={tone} className="size-10 rounded-lg" />
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <p className="text-[28px] leading-8 font-semibold tracking-[-0.04em] whitespace-nowrap tabular-nums">{value}</p>
        {delta}
      </div>
      {foot && <p className="truncate text-xs text-muted-foreground">{foot}</p>}
      {children && <div className="mt-auto flex pt-1">{children}</div>}
    </div>
  );
}
