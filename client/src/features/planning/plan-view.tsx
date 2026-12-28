import type { ReactNode } from "react";
import Link from "next/link";
import { Eyebrow, Facts, SectionTitle, StatusBadge } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { HistoryIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { ApprovalOut, CampaignDetail, PlanList, PlanOut } from "@/features/shared/api-types";
import { formatDay, formatMoney, objectiveLabels, PLACEMENT } from "@/features/shared/format";
import { PhaseBreakdown } from "./phase-breakdown";

export function PlanView({ campaign, plan, children }: { campaign: CampaignDetail; plan: PlanOut; children: ReactNode }) {
  const b = plan.brief;
  const budget = b.budget;
  const daily = budget.kind === "daily";
  const total = budget.amount_minor * (daily ? b.days : 1);
  const money = (amount: number) => formatMoney(amount, budget.currency);
  const dates = formatDay(b.starts_on) + " - " + formatDay(b.ends_on);
  const metrics = [
    ["Objective", objectiveLabels[b.objective] ?? b.objective, PLACEMENT],
    ["Duration", b.days + " days", dates],
    ["Planned spend", money(total), daily ? "Daily budget" : "Lifetime budget"],
    ["Daily average", money(Math.round(total / Math.max(b.days, 1))), b.phases.length + " campaign phases"],
  ];
  return (
    <>
      <Card role="region" aria-labelledby="idea-title">
        <CardContent className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Eyebrow>{campaign.product_name} / {metrics[0][1]}</Eyebrow>
            <Badge variant="secondary">Version {plan.version}</Badge>
          </div>
          <h2 id="idea-title" className="text-2xl font-semibold tracking-tight">{b.key_message}</h2>
          <p className="leading-relaxed text-muted-foreground">{b.rationale}</p>
          <dl className="mt-2 grid gap-y-4 border-t pt-5 sm:grid-cols-2 xl:grid-cols-4">
            {metrics.map(([label, value, note], i) => (
              <div key={label} className="grid min-w-0 content-start gap-2 pr-3 sm:even:border-l sm:even:pl-5 xl:not-first:border-l xl:not-first:pl-5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={"text-[clamp(21px,1.9vw,28px)] font-semibold tracking-tight " + (i === 0 ? "text-rusty-spice" : "")}>{value}</dd>
                <dd className="text-xs text-muted-foreground">{note}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <PhaseBreakdown phases={b.phases} total={total} currency={budget.currency} dates={dates}>
        <Card role="region" aria-labelledby="audience-title">
          <CardHeader><SectionTitle id="audience-title">Audience and placement</SectionTitle></CardHeader>
          <CardContent className="grid gap-4">
            <Facts items={[
              { label: "Audience", value: b.audience },
              { label: "Tone", value: b.tone },
              { label: "Placement", value: PLACEMENT },
              ...(b.occasion ? [{ label: "Occasion", value: b.occasion.name + " / " + formatDay(b.occasion.date) }] : []),
              ...(b.hashtags.length ? [{ label: "Hashtags", value: b.hashtags.join(" ") }] : []),
            ]} />
            <p className="border-t pt-4 text-sm text-muted-foreground">Brand version v{campaign.brand_version} informed this plan.</p>
          </CardContent>
        </Card>
        {children}
      </PhaseBreakdown>
    </>
  );
}

const decisionLabel = (d: ApprovalOut) =>
  d.decision === "approved" ? (d.standing ? "Approved" : "Approval withdrawn") : "Changes requested";

/** Every version and every G1 decision, newest first (FR-030). */
export function PlanHistory({ campaignId, plans, shown }: { campaignId: string; plans: PlanList; shown: number }) {
  const decisions = plans.decisions.filter((d) => d.gate === "g1");
  return (
    <Card role="region" aria-labelledby="history-title">
      <CardHeader className="flex items-center gap-3">
        <IconTile icon={HistoryIcon} />
        <SectionTitle id="history-title">Plan history</SectionTitle>
      </CardHeader>
      <CardContent>
        <ol className="divide-y">
          {plans.versions.map((version) => (
            <li key={version.id} className="grid gap-2 py-3 text-sm first:pt-0 last:pb-0">
              <div>
                {version.version === shown ? (
                  <strong className="font-semibold">Version {version.version} (shown)</strong>
                ) : (
                  <Link className="font-bold text-foreground underline underline-offset-2" href={`/campaigns/${campaignId}/plan?version=${version.version}`}>
                    Version {version.version}
                  </Link>
                )}
                <span className="text-muted-foreground">
                  {" "}
                  · {version.source === "edit" ? "edited" : "drafted"} {formatDay(version.created_at)}
                </span>
              </div>
              <ul className="grid gap-1.5">
                {decisions
                  .filter((d) => d.target_version === version.version)
                  .map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                      <StatusBadge status={d.decision}>{decisionLabel(d)}</StatusBadge>
                      <span>
                        by {d.role_at_decision} on {formatDay(d.decided_at)}
                        {d.feedback && <span> · “{d.feedback}”</span>}
                      </span>
                    </li>
                  ))}
              </ul>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
