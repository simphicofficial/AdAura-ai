import Link from "next/link";
import { DecisionPanel, Eyebrow, Facts } from "@/components/app/page";
import { StageChip, stageFamily } from "@/components/app/sunny";
import { SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { CampaignDetail as Detail, PlanOut as Plan } from "@/features/shared/api-types";
import { formatDay, formatMoney, objectiveLabels, PLACEMENT, presentationLabels } from "@/features/shared/format";
import { campaignState, campaignStates, nextStep, statusLabel } from "./stages";

/** The selected campaign's configuration, plan budget, history and next action (FR-093). */
export function CampaignInspector({ campaign, plan, planUnread = false }: { campaign: Detail; plan: Plan | null; planUnread?: boolean }) {
  const next = nextStep(campaign);
  return (
    <DecisionPanel aria-labelledby="inspector-title">
      <div className="space-y-1">
        <Eyebrow className="text-panel-muted">Campaign details</Eyebrow>
        <h2 id="inspector-title" className="text-xl font-extrabold tracking-tight">
          {campaign.name}
        </h2>
        <StageChip family={stageFamily(campaign.stage)} className="mt-2" />
      </div>
      <Facts
        tone="dark"
        items={[
          { label: "Objective", value: objectiveLabels[campaign.objective] ?? campaign.objective },
          // A draft may be waiting for approval: say so, as the list does.
          { label: "Status", value: campaign.status === "draft" ? campaignStates[campaignState(campaign)] : statusLabel(campaign.status) },
          { label: "Placement", value: PLACEMENT },
          { label: "Product", value: campaign.product_name },
          { label: "Presentation", value: presentationLabels[campaign.presentation_mode] ?? campaign.presentation_mode },
          {
            label: "Planned budget",
            value: plan ? formatMoney(plan.brief.budget.amount_minor, plan.brief.budget.currency) : planUnread ? "Could not load" : "No plan yet",
          },
          { label: "Brand version", value: `v${campaign.brand_version}` },
        ]}
      />
      <p className="flex items-start gap-2.5 rounded-xl bg-white/[0.07] px-3.5 py-3 text-sm text-panel-muted">
        <SparkleIcon className="mt-0.5 size-4 shrink-0 text-sun" />
        {campaign.guide.next_action}
      </p>
      {next.href ? (
        <Button asChild variant="inverse" size="lg">
          <Link href={next.href}>{next.label}</Link>
        </Button>
      ) : (
        <p className="text-sm text-panel-muted">{next.label} opens in the next release.</p>
      )}
      <div className="space-y-2">
        <h3 className="text-sm font-bold">Status history</h3>
        <ol className="grid gap-2.5 border-l-2 border-dashed border-panel-border pl-4 text-sm text-panel-muted">
          {campaign.status_history.map((change) => (
            <li key={`${change.changed_at}-${change.to_status}`} className="relative before:absolute before:top-1.5 before:-left-[1.4rem] before:size-2.5 before:rounded-full before:bg-sun">
              {statusLabel(change.to_status)} · {formatDay(change.changed_at)}
            </li>
          ))}
        </ol>
      </div>
      <Link className="text-sm font-bold text-sun hover:underline" href={`/campaigns/${campaign.id}`}>
        Open campaign
      </Link>
    </DecisionPanel>
  );
}
