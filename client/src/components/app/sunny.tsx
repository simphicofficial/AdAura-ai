import type { ComponentProps, ReactNode } from "react";
import {
  ApproveIcon,
  BriefIcon,
  CameraIcon,
  PlanIcon,
  PublishIcon,
  VisualsIcon,
  type AppIcon,
} from "@/components/icons";
import { Stepper } from "@/components/app/stepper";
import { cn } from "@/lib/utils";

/**
 * AdAura's custom elements (Agent OS theme, D50, design.md): stage colours, the stitched step thread,
 * icon tiles, date tiles and the empty-hanger illustration.
 */

export type StageFamily = "brief" | "approval" | "creative" | "live";

const families: Record<StageFamily, { label: string; icon: AppIcon; tint: string; ink: string }> = {
  brief: { label: "Brief & plan", icon: BriefIcon, tint: "bg-stage-brief", ink: "text-stage-brief-ink" },
  approval: { label: "Needs approval", icon: ApproveIcon, tint: "bg-stage-approval", ink: "text-stage-approval-ink" },
  creative: { label: "Photos & ads", icon: CameraIcon, tint: "bg-stage-creative", ink: "text-stage-creative-ink" },
  live: { label: "Live on Facebook", icon: PublishIcon, tint: "bg-stage-live", ink: "text-stage-live-ink" },
};

/** Which pastel family a workflow stage belongs to. */
export function stageFamily(stage: string): StageFamily {
  if (stage === "brief" || stage === "planning") return "brief";
  if (stage === "plan_review" || stage === "content_review") return "approval";
  if (["submitting", "submitted", "platform_review", "scheduled", "active", "paused", "completed"].includes(stage)) return "live";
  return "creative";
}

export function stageStyle(family: StageFamily) {
  return families[family];
}

/** A stage pill: pastel background, strong ink, an icon and always a text label. */
export function StageChip({ family, children, className }: { family: StageFamily; children?: ReactNode; className?: string }) {
  const f = families[family];
  const Icon = f.icon;
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full px-[9px] text-[11.5px] leading-none font-bold whitespace-nowrap", f.tint, f.ink, className)}>
      <Icon className="size-3" strokeWidth={2.2} />
      {children ?? f.label}
    </span>
  );
}

/** A rounded square holding one icon, used beside section titles. */
export function IconTile({
  icon: Icon,
  tone = "neutral",
  className,
}: {
  icon: AppIcon;
  tone?: StageFamily | "neutral" | "sun" | "dark";
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "bg-surface-muted text-ink-2",
    sun: "bg-sun text-foreground",
    dark: "bg-foreground text-background",
    brief: "bg-stage-brief text-stage-brief-ink",
    approval: "bg-stage-approval text-stage-approval-ink",
    creative: "bg-stage-creative text-stage-creative-ink",
    live: "bg-stage-live text-stage-live-ink",
  };
  return (
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-[11px]", tones[tone], className)} aria-hidden="true">
      <Icon className="size-[18px]" />
    </span>
  );
}

const threadIcons: AppIcon[] = [BriefIcon, PlanIcon, CameraIcon, VisualsIcon, ApproveIcon, PublishIcon];

/** The campaign's server-guided steps, drawn with the shared step bar. */
export function StepThread({
  steps,
  label = "Campaign steps",
  className,
}: {
  steps: { key: string; title: string; state: string; explanation?: string }[];
  label?: string;
  className?: string;
}) {
  return <Stepper label={label} className={className} steps={steps.map((step, i) => ({ ...step, icon: threadIcons[i % threadIcons.length] }))} />;
}

/** A calendar date tile: month over day on a pastel square. */
export function DateTile({ iso, family = "creative", className }: { iso: string; family?: StageFamily; className?: string }) {
  const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const month = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(date).toUpperCase();
  const day = date.getUTCDate();
  const f = families[family];
  return (
    <span className={cn("grid h-[3.25rem] w-12 shrink-0 place-content-center rounded-xl text-center leading-none", f.tint, className)} aria-hidden="true">
      <span className={cn("text-[0.6875rem] font-extrabold", f.ink)}>{month}</span>
      <span className="mt-1 text-lg font-extrabold text-foreground">{day}</span>
    </span>
  );
}

/** The empty-state drawing: a hanger on a sun circle with a sparkle. */
export function HangerIllustration({ className, ...props }: ComponentProps<"svg">) {
  return (
    <svg viewBox="0 0 56 56" aria-hidden="true" className={cn("size-14", className)} {...props}>
      <circle cx="28" cy="28" r="27" fill="var(--sun)" />
      <path
        d="M28 17a3 3 0 1 1 3-3M28 17v3l13 9.5a2 2 0 0 1-1.2 3.5H16.2a2 2 0 0 1-1.2-3.5L28 20"
        fill="none"
        stroke="var(--foreground)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M41 12l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1z" fill="var(--foreground)" />
    </svg>
  );
}

/** A stitched (dashed) divider. */
export function Stitch({ className }: { className?: string }) {
  return <hr className={cn("my-1 border-0 border-t-2 border-dashed border-border", className)} />;
}
