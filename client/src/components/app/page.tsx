import { Info } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { ApproveIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** The title block at the top of every workspace page. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
  children,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <header className={cn("mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-b border-border pb-5", className)}>
      <div className="min-w-0 space-y-1.5">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <PageTitle>{title}</PageTitle>
        {description && <p className="max-w-2xl text-[0.95rem] leading-relaxed text-muted-foreground">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function PageTitle({ className, ...props }: ComponentProps<"h1">) {
  return <h1 className={cn("text-[clamp(28px,3vw,44px)] leading-[1.15] font-[550] tracking-[-0.045em] [overflow-wrap:anywhere] [&_em]:display-accent", className)} {...props} />;
}

export function Eyebrow({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase", className)} {...props} />;
}

/** A titled section heading inside a card. */
export function SectionTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("text-xl font-semibold tracking-[-0.04em]", className)} {...props} />;
}

type Tone = "error" | "success" | "warning" | "info";
const toneStyles: Record<Tone, string> = {
  error: "bg-danger-soft text-danger",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  info: "bg-muted text-muted-foreground",
};
const toneIcons = { error: WarningIcon, success: ApproveIcon, warning: WarningIcon, info: Info };

/** An inline outcome message. Pass `role` for live announcements (alert, status or note). */
export function FormMessage({
  tone,
  className,
  children,
  ...props
}: { tone: Tone } & ComponentProps<"div">) {
  const Icon = toneIcons[tone];
  return (
    <div
      className={cn("flex items-start gap-3 rounded-2xl px-4 py-3 text-sm [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-2", toneStyles[tone], className)}
      {...props}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1">{children}</div>
    </div>
  );
}

const statusVariant: Record<string, "success" | "warning" | "danger" | "info" | "muted"> = {
  ready: "success",
  active: "success",
  approved: "success",
  connected: "success",
  pending: "warning",
  review: "warning",
  planning: "warning",
  checking: "warning",
  failed: "danger",
  rejected: "danger",
  unavailable: "danger",
  draft: "muted",
};

/** A status pill: the colour reinforces the label, never replaces it. */
export function StatusBadge({ status, children, className }: { status: string; children: ReactNode; className?: string }) {
  return (
    <Badge variant={statusVariant[status] ?? "muted"} className={cn("status-badge", className)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {children}
    </Badge>
  );
}

/** The dark panel for "the thing being decided": the selected campaign, the budget, the timing. */
export function DecisionPanel({ className, light = false, ...props }: ComponentProps<"section"> & { light?: boolean }) {
  return (
    <section
      className={cn(
        "relative grid min-w-0 content-start gap-4 overflow-hidden rounded-[20px] p-5",
          light ? "bg-linear-to-br from-seashell to-card text-foreground shadow-card" : "bg-panel text-panel-foreground [&_h2]:text-panel-foreground [&_h3]:text-panel-foreground",
        "[overflow-wrap:anywhere]",
        className,
      )}
      {...props}
    />
  );
}

/** A definition list of label/value rows. */
export function Facts({
  items,
  tone = "light",
  className,
}: {
  items: { label: ReactNode; value: ReactNode }[];
  tone?: "light" | "dark";
  className?: string;
}) {
  return (
    <dl className={cn("grid text-sm", className)}>
      {items.map((item, index) => (
        <div
          key={index}
          className={cn(
            "flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0",
            tone === "dark" ? "border-panel-border" : "border-border",
          )}
        >
          <dt className={cn("[overflow-wrap:normal]", tone === "dark" ? "text-panel-muted" : "text-muted-foreground")}>{item.label}</dt>
          <dd className="min-w-0 text-right font-medium">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
