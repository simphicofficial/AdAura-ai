import { Check, Ellipsis } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Crumbs } from "@/components/app/layout";
import { PageTitle } from "@/components/app/page";
import { StageChip, stageFamily } from "@/components/app/sunny";
import { ApproveIcon, BriefIcon, CameraIcon, PlanIcon, PublishIcon, VisualsIcon } from "@/components/icons";
import type { CampaignDetail } from "@/features/shared/api-types";
import { cn } from "@/lib/utils";

/** The screens of a campaign, with the guide stages (FR-031) that each one completes. */
const screens = [
  { id: "brief", label: "Brief", icon: BriefIcon, path: "", stages: ["brief"] },
  { id: "plan", label: "Plan", icon: PlanIcon, path: "/plan", stages: ["planning", "plan_review"] },
  { id: "creative", label: "Photos", icon: CameraIcon, path: "/products", stages: ["creative_input"] },
  { id: "ads", label: "Ads", icon: VisualsIcon, path: "/studio", stages: ["content_review"] },
  { id: "review", label: "Review", icon: ApproveIcon, path: "/review", stages: ["content_review"] },
  { id: "publish", label: "Publish", icon: PublishIcon, path: "/publish", stages: ["publish"] },
] as const;

type Guide = CampaignDetail["guide"];

function CampaignNav({ id, active, guide }: { id: string; active: string; guide: Guide }) {
  const done = (stages: readonly string[]) => stages.every((key) => guide.stages.find((stage) => stage.key === key)?.state === "done");
  return (
    <nav aria-label="Campaign sections" className="@container/nav">
      <ul className="grid grid-cols-6 gap-1 rounded-[20px] bg-card p-[5px] md:bg-bright-snow @xl/nav:flex @xl/nav:gap-1.5 @xl/nav:rounded-pill">
        {screens.map((screen, index) => {
          const current = screen.id === active;
          const complete = done(screen.stages);
          const Icon = complete && !current ? Check : screen.icon;
          return (
            <li key={screen.id} className={"col-span-2 flex min-w-0 items-center gap-1.5 @xl/nav:flex-1"}>
              {index > 0 && <span aria-hidden="true" className={cn("hidden h-0.5 w-4 shrink-0 rounded-full @3xl/nav:block",done(screens[index - 1].stages) ? "bg-crimson-carrot/60" : "bg-border")} />}
              <Link
                href={`/campaigns/${id}${screen.path}`}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-pill px-1 text-xs font-medium whitespace-nowrap transition-colors @xl/nav:gap-2 @xl/nav:text-sm",
                  current ? "bg-onyx font-semibold text-white" : "text-muted-foreground hover:bg-seashell hover:text-rusty-spice",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("grid shrink-0 place-items-center rounded-full", current ? "size-5 bg-crimson-carrot text-white @xl/nav:size-6" : "size-4", complete && !current && "size-6 border border-crimson-carrot text-rusty-spice bg-seashell")}
                >
                  <Icon className={current ? "size-3 @xl/nav:size-3.5" : "size-4"} />
                </span>
                {screen.label}
                {complete && <span className="sr-only"> (done)</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Guided mode (FR-031): what to do next, and on request every stage with what it needs. */
function CampaignGuide({ guide }: { guide: Guide }) {
  return (
    <details className="group/guide relative min-w-0 max-w-full text-xs">
      <summary title="See every step" className="relative grid size-10 cursor-pointer list-none place-items-center rounded-full border hover:bg-bright-snow [&::-webkit-details-marker]:hidden">
        <Ellipsis aria-hidden className="size-4" />
        <span className="sr-only">See every step</span>
      </summary>
      <div className="absolute right-0 top-full z-30 mt-2 grid max-h-[55vh] w-[min(26rem,82vw)] gap-4 overflow-y-auto rounded-2xl border bg-card p-5 shadow-xl max-sm:fixed max-sm:inset-x-4 max-sm:top-36 max-sm:w-auto">
        <p className="text-sm font-medium">{guide.next_action}</p>
        <ol aria-label="Campaign steps" className="grid gap-4">
        {guide.stages.map((stage, index) => (
          <li key={stage.key} aria-current={stage.state === "current" ? "step" : undefined} className="flex gap-3">
            <span
              aria-hidden="true"
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
                stage.state === "current" ? "bg-crimson-carrot text-white" : "bg-card text-rusty-spice shadow-[inset_0_0_0_1px_var(--accent-line)]",
              )}
            >
              {stage.state === "done" ? <Check className="size-3.5" strokeWidth={2.4} /> : index + 1}
            </span>
            <span className="min-w-0">
              <span className="font-semibold">{stage.title}</span>
              {stage.state === "done" && <span className="sr-only"> (done)</span>}
              <span className="mt-0.5 block text-[13px] text-muted-foreground">{stage.explanation}</span>
            </span>
          </li>
        ))}
        </ol>
      </div>
    </details>
  );
}

/** The top of every campaign screen: where you are, the title, the six screens and the next action. */
export function CampaignHeader({
  campaign,
  active,
  title,
  section,
  actions,
}: {
  campaign: CampaignDetail;
  active: (typeof screens)[number]["id"];
  title: ReactNode;
  /** Names the screen in the path when the title is the campaign's name. */
  section?: string;
  actions?: ReactNode;
}) {
  const path = section ? [{ label: campaign.name, href: `/campaigns/${campaign.id}` }, { label: section }] : [{ label: campaign.name }];
  return (
    <section aria-label="Campaign" className="campaign-heading mb-[22px] grid min-w-0 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div className="min-w-0 space-y-1.5">
          <Crumbs items={[{ label: "Campaigns", href: "/campaigns" }, ...path]} />
          <PageTitle>{title}</PageTitle>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          <StageChip family={stageFamily(campaign.stage)} />
          {actions}
          <CampaignGuide guide={campaign.guide} />
        </div>
      </header>
      <CampaignNav id={campaign.id} active={active} guide={campaign.guide} />
    </section>
  );
}
