import Link from "next/link";
import type { ReactNode } from "react";
import { StageChip, StepThread, stageFamily, stageStyle } from "@/components/app/sunny";
import { ApproveIcon, BriefIcon, CameraIcon, PlanIcon, PublishIcon, SparkleIcon } from "@/components/icons";
import type { CampaignDetail } from "@/features/shared/api-types";
import { objectiveLabels } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import { LinkPending } from "@/components/app/link-pending";

/**
 * The top of every campaign screen (Sunny studio): a stage-coloured tile, the title, the stage chip,
 * the stitched step thread with the next action, and tabs for Brief, Plan, Photos & ads, Review and Publish.
 */
export function CampaignHeader({
  campaign,
  active,
  title,
  eyebrow,
  actions,
}: {
  campaign: CampaignDetail;
  active: "brief" | "plan" | "creative" | "review" | "publish";
  title: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
}) {
  const family = stageFamily(campaign.stage);
  const style = stageStyle(family);
  const tabs = [
    { id: "brief", label: "Brief", icon: BriefIcon, href: `/campaigns/${campaign.id}` },
    { id: "plan", label: "Plan", icon: PlanIcon, href: `/campaigns/${campaign.id}/plan` },
    { id: "creative", label: "Photos & ads", icon: CameraIcon, href: `/campaigns/${campaign.id}/products` },
    { id: "review", label: "Review", icon: ApproveIcon, href: `/campaigns/${campaign.id}/review` },
    { id: "publish", label: "Publish", icon: PublishIcon, href: `/campaigns/${campaign.id}/publish` },
  ] as const;
  return (
    <section aria-label="Campaign" className="mb-6 overflow-hidden rounded-[1.75rem] bg-card">
      <div className="flex flex-wrap items-center gap-4 px-5 pt-5 md:px-7 md:pt-6">
        <span
          aria-hidden="true"
          className={cn("grid size-14 shrink-0 place-items-center rounded-2xl text-xl font-extrabold", style.tint, style.ink)}
        >
          {campaign.name.trim().charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-[1_1_18rem] space-y-1">
          {eyebrow && <div className="text-sm font-semibold text-muted-foreground">{eyebrow}</div>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="text-[1.6rem] leading-tight font-extrabold tracking-tight md:text-[1.75rem]">{title}</h1>
            <StageChip family={family} />
          </div>
          <p className="text-sm text-muted-foreground">
            {campaign.product_name} · {objectiveLabels[campaign.objective] ?? campaign.objective} · Facebook Feed
          </p>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>

      <div className="px-3 pt-6 md:px-7">
        <StepThread steps={campaign.guide.stages} />
        <p className="mt-5 flex items-start gap-2.5 rounded-xl bg-sun-soft px-3.5 py-2.5 text-sm font-medium text-foreground">
          <SparkleIcon className="mt-0.5 size-4 shrink-0" />
          {campaign.guide.next_action}
        </p>
      </div>

      <nav aria-label="Campaign sections" className="mt-4 flex gap-6 overflow-x-auto border-t px-5 md:px-7">
        {tabs.map((tab) => {
          const current = tab.id === active;
          const Icon = tab.icon;
          return (
            <Link
              key={tab.id}
              href={tab.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "-mb-px flex items-center gap-2 border-b-[3px] py-3.5 text-[0.95rem] font-bold whitespace-nowrap",
                current ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-[1.1rem]" />
              {tab.label}
              <LinkPending />
            </Link>
          );
        })}
      </nav>
    </section>
  );
}
