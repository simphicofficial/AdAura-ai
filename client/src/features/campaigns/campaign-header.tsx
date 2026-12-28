import { Check, ChevronLeft, CircleCheck, FileText, Images, Rocket, Target } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { CampaignDetail } from "@/features/shared/api-types";
import { formatDay } from "@/features/shared/format";
import { CampaignOptions } from "./campaign-options";
import { HeaderStatus } from "./header-status";

/** The prototype's five steps, with the guide stages (FR-031) that each one completes. */
const screens = [
  { id: "brief", label: "Brief", icon: FileText, path: "", stages: ["brief"] },
  { id: "plan", label: "Plan", icon: Target, path: "/plan", stages: ["planning", "plan_review"] },
  { id: "creative", label: "Photos & ads", icon: Images, path: "/products", stages: ["creative_input", "generating"] },
  { id: "review", label: "Review", icon: CircleCheck, path: "/review", stages: ["content_review"] },
  { id: "publish", label: "Publish", icon: Rocket, path: "/publish", stages: ["publish"] },
] as const;

type Guide = CampaignDetail["guide"];

function CampaignNav({ id, active, guide }: { id: string; active: string; guide: Guide }) {
  const stage = (key: string) => guide.stages.find((each) => each.key === key);
  // The guide lists only the stages it knows, so a step is done when all of those it has are.
  const done = (keys: readonly string[]) => {
    const known = keys.map(stage).filter((each) => each !== undefined);
    return known.length > 0 && known.every((each) => each.state === "done");
  };
  const here = screens.findIndex((screen) => screen.id === active);
  return (
    <nav aria-label="Campaign steps" className="steps-nav">
      {screens.map((screen, index) => {
        const Icon = screen.icon;
        // As in the prototype, only the steps before this one carry their tick.
        const complete = index < here && done(screen.stages);
        return (
          <Fragment key={screen.id}>
            {index > 0 && <span aria-hidden="true" className={index <= here && done(screens[index - 1].stages) ? "step-line done" : "step-line"} />}
            <Link href={`/campaigns/${id}${screen.path}`} aria-current={screen.id === active ? "step" : undefined} className="stp" title={stage(screen.stages[0])?.explanation}>
              <span aria-hidden="true" className={complete ? "step-icon done" : "step-icon"}>
                {complete ? <Check className="size-3.5" strokeWidth={3} /> : <Icon className="size-[13px]" strokeWidth={2.2} />}
              </span>
              {screen.label}
              {complete && <span className="sr-only"> (done)</span>}
            </Link>
          </Fragment>
        );
      })}
    </nav>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });

/** "today", or the date: how the header says when something happened. */
export function whenWords(iso: string): string {
  return day(iso) === day(new Date().toISOString()) ? "today" : formatDay(iso);
}

export function savedWords(iso: string): string {
  return Date.now() - Date.parse(iso) < 120_000 ? "Saved just now" : `Saved ${whenWords(iso)}`;
}

/** The top of every campaign screen: where you are, the title, what is saved and the five steps. */
export function CampaignHeader({ campaign, active, title, status }: { campaign: CampaignDetail; active: (typeof screens)[number]["id"]; title: ReactNode; status?: string }) {
  return (
    <section aria-label="Campaign" className="campaign-top campaign-heading">
      <div className="campaign-bar">
        <div className="campaign-names">
          <div className="flow-crumb">
            <Link href="/campaigns">
              <ChevronLeft aria-hidden="true" className="size-[15px]" />
              Campaigns
            </Link>
            <span aria-hidden="true">/</span>
            <span className="flow-name" title={campaign.name}>
              {campaign.name}
            </span>
          </div>
          <h1>{title}</h1>
        </div>
        <HeaderStatus key={active}>{status ?? savedWords(campaign.updated_at)}</HeaderStatus>
        <CampaignOptions campaign={campaign} />
      </div>
      <CampaignNav id={campaign.id} active={active} guide={campaign.guide} />
    </section>
  );
}
