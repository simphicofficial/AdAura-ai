import Link from "next/link";
import type { CampaignDetail as Detail, PlanOut as Plan } from "@/features/shared/api-types";
import { formatDay, formatMoney, objectiveLabels, PLACEMENT, presentationLabels } from "@/features/shared/format";
import { nextStep, statusLabel } from "./stages";

/** The selected campaign's configuration, plan budget, history and next action (FR-093). */
export function CampaignInspector({ campaign, plan }: { campaign: Detail; plan: Plan | null }) {
  const next = nextStep(campaign);
  return (
    <section className="inspector" aria-labelledby="inspector-title">
      <p className="eyebrow">Campaign details</p>
      <h2 id="inspector-title">{campaign.name}</h2>
      <dl className="inspector-facts">
        <div>
          <dt>Objective</dt>
          <dd>{objectiveLabels[campaign.objective] ?? campaign.objective}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{statusLabel(campaign.status)}</dd>
        </div>
        <div>
          <dt>Placement</dt>
          <dd>{PLACEMENT}</dd>
        </div>
        <div>
          <dt>Product</dt>
          <dd>{campaign.product_name}</dd>
        </div>
        <div>
          <dt>Presentation</dt>
          <dd>{presentationLabels[campaign.presentation_mode] ?? campaign.presentation_mode}</dd>
        </div>
        <div>
          <dt>Planned budget</dt>
          <dd>{plan ? formatMoney(plan.brief.budget.amount_minor, plan.brief.budget.currency) : "No plan yet"}</dd>
        </div>
        <div>
          <dt>Brand version</dt>
          <dd>v{campaign.brand_version}</dd>
        </div>
      </dl>
      <p className="inspector-next">{campaign.guide.next_action}</p>
      {next.href ? (
        <Link className="button-link inverse" href={next.href}>
          {next.label}
        </Link>
      ) : (
        <p className="inspector-note">{next.label} opens in the next release.</p>
      )}
      <h3>Status history</h3>
      <ol className="history-list">
        {campaign.status_history.map((change) => (
          <li key={`${change.changed_at}-${change.to_status}`}>
            {statusLabel(change.to_status)} · {formatDay(change.changed_at)}
          </li>
        ))}
      </ol>
      <Link className="text-link inverse" href={`/campaigns/${campaign.id}`}>
        Open campaign
      </Link>
    </section>
  );
}
