import Link from "next/link";
import type { ApprovalOut, CampaignDetail, PlanList, PlanOut } from "@/features/shared/api-types";
import { formatDay, formatMoney, objectiveLabels, PLACEMENT } from "@/features/shared/format";

/** The expanded plan (FR-025–028): idea, audience and placement, timing, budget, brand context. */
export function PlanView({ campaign, plan }: { campaign: CampaignDetail; plan: PlanOut }) {
  const brief = plan.brief;
  const money = (minor: number) => formatMoney(minor, brief.budget.currency);
  return (
    <>
      <section className="plan-idea" aria-labelledby="idea-title">
        <p className="eyebrow">The campaign idea</p>
        <h2 id="idea-title">{campaign.name}</h2>
        <p>{brief.key_message}</p>
        <p className="muted">{brief.rationale}</p>
        <p className="plan-version">Version {plan.version}</p>
      </section>

      <div className="plan-columns">
        <section className="card" aria-labelledby="audience-title">
          <h2 id="audience-title">Audience and placement</h2>
          <p className="eyebrow">Campaign objective</p>
          <p className="plan-strong">{objectiveLabels[brief.objective] ?? brief.objective}</p>
          <dl className="facts">
            <div>
              <dt>Audience</dt>
              <dd>{brief.audience}</dd>
            </div>
            <div>
              <dt>Tone</dt>
              <dd>{brief.tone}</dd>
            </div>
            <div>
              <dt>Placement</dt>
              <dd>{PLACEMENT}</dd>
            </div>
          </dl>
          <p className="field-hint">Only Facebook Feed single-image ads are planned in this release.</p>
        </section>

        <section className="card" aria-labelledby="timing-title">
          <h2 id="timing-title">Timing and narrative</h2>
          <p className="eyebrow">
            {formatDay(brief.starts_on)} – {formatDay(brief.ends_on)} · {brief.days} days
          </p>
          {brief.occasion && (
            <p>
              Built around <strong>{brief.occasion.name}</strong> on {formatDay(brief.occasion.date)}.
            </p>
          )}
          <ol className="phase-list">
            {brief.phases.map((phase) => (
              <li key={`${phase.name}-${phase.starts_on}`}>
                <p className="plan-strong">
                  {formatDay(phase.starts_on)} · {phase.name}
                </p>
                <p>
                  Until {formatDay(phase.ends_on)}. {phase.ads_per_week} ads per week. {phase.focus}
                </p>
              </li>
            ))}
          </ol>
          {brief.hashtags.length > 0 && (
            <ul className="chips" aria-label="Hashtags">
              {brief.hashtags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          )}
        </section>

        <section className="proposal-panel" aria-labelledby="budget-title">
          <h2 id="budget-title">Budget</h2>
          <p className="eyebrow">Total planned spend · {brief.budget.kind === "daily" ? "daily budget" : "lifetime budget"}</p>
          <p className="proposal-total">{money(brief.budget.amount_minor)}</p>
          <dl className="facts">
            {brief.phases.map((phase) => (
              <div key={`${phase.name}-budget`}>
                <dt>{phase.name}</dt>
                <dd>{money(phase.allocation_minor)}</dd>
              </div>
            ))}
          </dl>
          <p className="panel-note">A proposal for the planned Meta campaign. Nothing is spent until you publish.</p>
        </section>
      </div>

      <div className="plan-notes">
        <section className="brand-note" aria-label="Brand context">
          <p>
            <strong>Brand context attached.</strong> Brand version v{campaign.brand_version} informed this plan.
          </p>
        </section>
        <section className="brand-note" aria-label="Your next step">
          <p>
            <strong>Your next step.</strong> Approve this plan, then add product images
            {campaign.presentation_mode === "on_model" ? " and choose a model and fitting" : ""}. Publishing needs a separate
            approval.
          </p>
        </section>
      </div>
    </>
  );
}

const decisionLabel = (d: ApprovalOut) =>
  d.decision === "approved" ? (d.standing ? "Approved" : "Approval withdrawn") : "Changes requested";

/** Every version and every G1 decision, newest first (FR-030). */
export function PlanHistory({ campaignId, plans, shown }: { campaignId: string; plans: PlanList; shown: number }) {
  const decisions = plans.decisions.filter((d) => d.gate === "g1");
  return (
    <section className="card plan-history" aria-labelledby="history-title">
      <h2 id="history-title">Plan history</h2>
      <ol className="history-rows">
        {plans.versions.map((version) => (
          <li key={version.id}>
            <div>
              {version.version === shown ? (
                <strong>Version {version.version} (shown)</strong>
              ) : (
                <Link className="text-link" href={`/campaigns/${campaignId}/plan?version=${version.version}`}>
                  Version {version.version}
                </Link>
              )}
              <span className="muted"> · {version.source === "edit" ? "edited" : "drafted"} {formatDay(version.created_at)}</span>
            </div>
            <ul>
              {decisions
                .filter((d) => d.target_version === version.version)
                .map((d) => (
                  <li key={d.id}>
                    <span className={`status-badge status-${d.decision}`}>{decisionLabel(d)}</span> by {d.role_at_decision} on{" "}
                    {formatDay(d.decided_at)}
                    {d.feedback && <span className="muted"> · “{d.feedback}”</span>}
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
