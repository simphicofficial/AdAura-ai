import type { PlanOut } from "@/features/shared/api-types";
import { formatDay, formatMoney, PLACEMENT } from "@/features/shared/format";

/** A plan version shown read-only: for a Viewer, or once the plan is approved. */
export function ProposalSummary({ plan }: { plan: PlanOut }) {
  const brief = plan.brief;
  return (
    <div className="proposal-summary">
      <div className="proposal-idea">
        <p className="proposal-message">{brief.key_message}</p>
        <p>{brief.rationale}</p>
      </div>
      <p className="eyebrow">Proposed campaign budget</p>
      <p className="proposal-total">{formatMoney(brief.budget.amount_minor, brief.budget.currency)}</p>
      <dl className="facts">
        <div>
          <dt>Audience</dt>
          <dd>{brief.audience}</dd>
        </div>
        <div>
          <dt>Placement</dt>
          <dd>{PLACEMENT}</dd>
        </div>
        <div>
          <dt>Dates</dt>
          <dd>
            {formatDay(brief.starts_on)} – {formatDay(brief.ends_on)}
          </dd>
        </div>
        <div>
          <dt>Tone</dt>
          <dd>{brief.tone}</dd>
        </div>
        <div>
          <dt>Hashtags</dt>
          <dd>{brief.hashtags.join(" ") || "None"}</dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>{plan.version}</dd>
        </div>
      </dl>
    </div>
  );
}
