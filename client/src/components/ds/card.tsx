import type { ComponentProps, ReactNode } from "react";
import { IconTile, type StageFamily } from "@/components/app/sunny";
import type { AppIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * Card anatomy from the AdAura Agent OS design system (design.md, "Cards"): fixed padding, one-line titles,
 * and nothing inside wraps unexpectedly. Long names truncate with an ellipsis; values and dates never do.
 */

export type CardTone = StageFamily | "neutral" | "sun";

export function DsCard({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("ds-surface flex min-w-0 flex-col rounded-2xl", className)} {...props} />;
}

export function DsCardHead({
  icon,
  tone = "neutral",
  title,
  titleId,
  sub,
  actions,
  className,
}: {
  icon?: AppIcon;
  tone?: CardTone;
  title: ReactNode;
  titleId: string;
  sub?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-3 px-6 pt-5", className)}>
      {icon && <IconTile icon={icon} tone={tone} />}
      <div className="min-w-[9rem] flex-1 basis-0">
        <h2 id={titleId} className="truncate text-base leading-[22px] font-extrabold">
          {title}
        </h2>
        {sub && <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function DsCardBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("min-w-0 flex-1 px-6 pt-4 pb-6", className)} {...props} />;
}

export function DsCardFoot({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "mt-auto flex min-w-0 items-center gap-2.5 overflow-hidden rounded-b-2xl border-t border-line-soft bg-surface-sunken px-6 py-3 text-[12.5px] whitespace-nowrap text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** A label on the left (truncates) and a value on the right (never wraps). */
export function KvRow({ label, value, className }: { label: ReactNode; value: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-10 items-center justify-between gap-4 border-t border-line-soft text-[13.5px] first:border-t-0", className)}>
      <span className="min-w-0 truncate font-semibold text-muted-foreground">{label}</span>
      <span className="shrink-0 font-extrabold whitespace-nowrap tabular-nums">{value}</span>
    </div>
  );
}

/** A list row: a leading tile, a title and a meta line (both truncate), and a trailing slot. */
export function ListRow({
  lead,
  title,
  meta,
  end,
  className,
}: {
  lead?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-14 min-w-0 items-center gap-3 border-t border-line-soft py-2 first:border-t-0", className)}>
      {lead}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-extrabold">{title}</div>
        {meta && <div className="truncate text-xs text-muted-foreground">{meta}</div>}
      </div>
      {end && <div className="shrink-0 text-right whitespace-nowrap">{end}</div>}
    </div>
  );
}

/** The count beside a title: a small quiet pill. */
export function CountPill({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-grid h-5 min-w-5 place-items-center rounded-full bg-surface-muted px-1.5 text-[11px] font-extrabold text-ink-2 tabular-nums", className)}>
      {children}
    </span>
  );
}
