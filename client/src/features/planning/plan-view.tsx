import type { ReactNode } from "react";
import Link from "next/link";
import { StatusBadge } from "@/components/app/page";
import type { ApprovalOut, CampaignDetail, PlanList, PlanOut } from "@/features/shared/api-types";
import { formatMoney, formatRange, objectiveLabels } from "@/features/shared/format";
import { whenWords } from "@/features/campaigns/campaign-header";
import { PhaseBreakdown } from "./phase-breakdown";

/** From the brand profile: a plan does not hold these (docs/agent/CONFLICTS.md). */
export type PlanBrand = { name: string; market: string; language: string };

/** One plan version: the idea and its figures, then timeline, budget and audience. `children` sit under the budget. */
export function PlanView({ campaign, plan, brand, children }: { campaign: CampaignDetail; plan: PlanOut; brand: PlanBrand; children: ReactNode }) {
  const b = plan.brief;
  const objective = objectiveLabels[b.objective] ?? b.objective;
  const money = (amount: number) => formatMoney(amount, b.budget.currency);
  const metrics = [
    ["Objective", objective, "Facebook Feed"],
    ["Duration", `${b.days} ${b.days === 1 ? "day" : "days"}`, formatRange(b.starts_on, b.ends_on, false)],
    ["Planned spend", money(b.total_minor), b.budget.kind === "daily" ? "Daily budget" : "Lifetime budget"],
    ["Daily average", money(Math.round(b.total_minor / Math.max(b.days, 1))), `${b.phases.length} campaign ${b.phases.length === 1 ? "phase" : "phases"}`],
  ];
  const audience = [
    ["Audience", b.audience],
    ["Location", brand.market || "Not set"],
    ["Where it appears", "Facebook Feed, one picture"],
    ["Tone", b.tone],
    ["Hashtags", b.hashtags.join(" ") || "None"],
    ["Language", brand.language || "Not set"],
  ];
  return (
    <div className="pv-view">
      <section aria-labelledby="idea-title" className="pv-box">
        <div className="pv-copy">
          <span className="pv-label">
            {brand.name || campaign.product_name} / {objective}
          </span>
          <h2 id="idea-title">{b.key_message}</h2>
          {b.rationale && <p>{b.rationale}</p>}
        </div>
        <div className="pv-metrics">
          {metrics.map(([label, value, note]) => (
            <div key={label} className="pv-metric">
              <span>{label}</span>
              {/* The largest budgets are smaller, and break before the number, never inside it. */}
              <strong className={value.length > 14 ? "long" : undefined}>{value.replace("\u00a0", " ")}</strong>
              <small>{note}</small>
            </div>
          ))}
        </div>
      </section>

      <div className="pv-columns">
        <PhaseBreakdown brief={b} />
        <section aria-labelledby="audience-title" className="pv-box pv-audience">
          <h2 id="audience-title">Audience &amp; placement</h2>
          {audience.map(([label, value]) => (
            <div key={label} className="pv-pair">
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </section>
        <div className="pv-controls">{children}</div>
      </div>
    </div>
  );
}

const decisionLabel = (d: ApprovalOut) =>
  d.decision === "approved" ? (d.standing ? "Approved" : "Approval withdrawn") : "Changes requested";

/** Every version and every G1 decision, newest first (FR-030). */
export function PlanHistory({ campaignId, plans, shown }: { campaignId: string; plans: PlanList; shown: number }) {
  const decisions = plans.decisions.filter((d) => d.gate === "g1");
  const when = (iso: string) => whenWords(iso).replace(/^t/, "T");
  return (
    <section aria-labelledby="history-title" className="pv-box pv-history">
      <h2 id="history-title">Versions</h2>
      <ol>
        {plans.versions.map((version) => (
          <li key={version.id} className="grid gap-1.5">
            <div className="pv-version">
              {version.version === shown ? (
                <span>Version {version.version}, shown</span>
              ) : (
                <Link href={`/campaigns/${campaignId}/plan?version=${version.version}`}>Version {version.version}</Link>
              )}
              <strong title={version.source === "edited" ? "Edited" : "Drafted"}>{when(version.created_at)}</strong>
            </div>
            {decisions
              .filter((d) => d.target_version === version.version)
              .map((d) => (
                <div key={d.id} className="grid justify-items-start gap-1 text-[13px]">
                  <StatusBadge status={d.decision}>{decisionLabel(d)}</StatusBadge>
                  {d.feedback && <p>“{d.feedback}”</p>}
                </div>
              ))}
          </li>
        ))}
      </ol>
    </section>
  );
}
