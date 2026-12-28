import type { ReactNode } from "react";
import Link from "next/link";
import { Eyebrow, Facts, SectionTitle, StatusBadge } from "@/components/app/page";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { ApprovalOut, CampaignDetail, PlanList, PlanOut } from "@/features/shared/api-types";
import { formatDay, formatMoney, formatRange, objectiveLabels, PLACEMENT } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import { PhaseBreakdown } from "./phase-breakdown";

/** One plan version: the idea and its figures, then timeline, budget and audience. `children` sit under the budget. */
export function PlanView({ campaign, plan, children }: { campaign: CampaignDetail; plan: PlanOut; children: ReactNode }) {
  const b = plan.brief;
  const objective = objectiveLabels[b.objective] ?? b.objective;
  const money = (amount: number) => formatMoney(amount, b.budget.currency);
  const metrics = [
    ["Objective", objective, "Facebook Feed"],
    ["Duration", `${b.days} ${b.days === 1 ? "day" : "days"}`, formatRange(b.starts_on, b.ends_on)],
    ["Planned spend", money(b.total_minor), b.budget.kind === "daily" ? "Daily budget" : "Lifetime budget"],
    ["Daily average", money(Math.round(b.total_minor / Math.max(b.days, 1))), `${b.phases.length} campaign ${b.phases.length === 1 ? "phase" : "phases"}`],
  ];
  return (
    <div className="@container grid min-w-0 gap-5">
      <Card role="region" aria-labelledby="idea-title">
        <CardContent className="grid min-w-0 gap-2.5">
          <Eyebrow>{campaign.product_name} / {objective}</Eyebrow>
          <h2 id="idea-title" className="text-[22px] leading-tight font-semibold tracking-tight @3xl:text-[25px]">{b.key_message}</h2>
          {b.rationale && <p className="leading-relaxed text-muted-foreground">{b.rationale}</p>}
          <dl className="mt-2.5 grid grid-cols-2 gap-y-4 border-t pt-[18px] @3xl:grid-cols-4">
            {metrics.map(([label, value, note], i) => (
              <div key={label} className="grid min-w-0 content-start gap-1 pr-3 even:border-l even:pl-3.5 @3xl:not-first:border-l @3xl:not-first:pl-6">
                <dt className="text-[13px] text-muted-foreground">{label}</dt>
                {/* The largest budgets are smaller, and break before the number, never inside it. */}
                <dd
                  className={cn(
                    "font-semibold tracking-tight [overflow-wrap:normal]",
                    value.length > 14 ? "text-[17px] @3xl:text-xl" : "text-[19px] @3xl:text-[27px]",
                    i === 0 && "text-rusty-spice",
                  )}
                >
                  {value.replace("\u00a0", " ")}
                </dd>
                <dd className="text-[13px] text-muted-foreground">{note}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <div className="grid min-w-0 gap-5 @3xl:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <PhaseBreakdown brief={b} />
        <Card role="region" aria-labelledby="audience-title">
          <CardHeader>
            <SectionTitle id="audience-title">Audience and placement</SectionTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            <Facts
              className="flex-1 border-t [&>div]:items-center"
              items={[
                { label: "Audience", value: b.audience },
                { label: "Appears in", value: PLACEMENT },
                { label: "Tone", value: b.tone },
                ...(b.occasion ? [{ label: "Occasion", value: `${b.occasion.name} · ${formatDay(b.occasion.date)}` }] : []),
                { label: "Hashtags", value: b.hashtags.join(" ") || "None" },
                { label: "Brand profile", value: `Version ${campaign.brand_version}` },
              ]}
            />
          </CardContent>
        </Card>
        <div className="flex min-w-0 flex-col gap-5">{children}</div>
      </div>
    </div>
  );
}

const decisionLabel = (d: ApprovalOut) =>
  d.decision === "approved" ? (d.standing ? "Approved" : "Approval withdrawn") : "Changes requested";

/** Every version and every G1 decision, newest first (FR-030). */
export function PlanHistory({ campaignId, plans, shown }: { campaignId: string; plans: PlanList; shown: number }) {
  const decisions = plans.decisions.filter((d) => d.gate === "g1");
  return (
    <Card role="region" aria-labelledby="history-title">
      <CardContent className="grid gap-3">
        <h2 id="history-title" className="text-[17px] font-semibold tracking-tight">Versions</h2>
        <ol className="grid gap-3">
          {plans.versions.map((version) => (
            <li key={version.id} className="grid gap-1.5">
              <div className="flex items-baseline justify-between gap-4">
                {version.version === shown ? (
                  <span className="font-medium">Version {version.version}, shown</span>
                ) : (
                  <Link className="font-medium text-rusty-spice underline-offset-4 hover:underline" href={`/campaigns/${campaignId}/plan?version=${version.version}`}>
                    Version {version.version}
                  </Link>
                )}
                <span className="text-right text-[13px] text-muted-foreground">
                  {version.source === "edited" ? "Edited" : "Drafted"} {formatDay(version.created_at)}
                </span>
              </div>
              {decisions
                .filter((d) => d.target_version === version.version)
                .map((d) => (
                  <div key={d.id} className="grid justify-items-start gap-1 text-[13px] text-muted-foreground">
                    <StatusBadge status={d.decision}>{decisionLabel(d)}</StatusBadge>
                    {d.feedback && <p>“{d.feedback}”</p>}
                  </div>
                ))}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
