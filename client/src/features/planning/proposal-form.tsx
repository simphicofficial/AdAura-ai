"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { PlanOut } from "@/features/shared/api-types";
import { formatMoney, PLACEMENT } from "@/features/shared/format";
import { editPlan } from "./actions";

/** Minor units as currency units for an input, keeping any part unit (2400050 → "24000.5"). */
const units = (minor: number) => String(minor / 100);

/** The editable proposal (FR-029): every field of the newest plan version, saved as a new version. */
export function ProposalForm({ campaignId, plan }: { campaignId: string; plan: PlanOut }) {
  const [state, formAction, pending] = useActionState(editPlan, { status: "idle" });
  const brief = plan.brief;
  const value = (name: string, fallback: string) => state.values?.[name] ?? fallback;
  const problems = Object.values(state.fieldErrors ?? {});

  return (
    <form action={formAction} className="campaign-form proposal-form">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="version" value={plan.version} />
      <input type="hidden" name="currency" value={brief.budget.currency} />
      <input type="hidden" name="phase_count" value={brief.phases.length} />

      <div className="proposal-idea">
        <p className="proposal-message">{brief.key_message}</p>
        <p>{brief.rationale}</p>
      </div>
      <p className="eyebrow">Proposed campaign budget</p>
      <p className="proposal-total">{formatMoney(brief.total_minor, brief.budget.currency)}</p>
      <p className="panel-note">
        {PLACEMENT} · {brief.budget.kind === "daily" ? "daily budget" : "lifetime budget"} · version {plan.version}
      </p>

      <div aria-live="polite">
        {state.status === "error" && (
          <div className="form-message error" role="alert">
            <p>
              {state.message}{" "}
              {(state.code === "stale_version" || state.code === "not_reviewable") && <Link href={`/campaigns/${campaignId}`}>Reload</Link>}
            </p>
            {problems.length > 0 && (
              <ul>
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="field">
        <label htmlFor="audience">Audience</label>
        <input id="audience" name="audience" type="text" maxLength={500} defaultValue={value("audience", brief.audience)} />
      </div>
      <div className="field">
        <label htmlFor="key_message">Key message</label>
        <input id="key_message" name="key_message" type="text" maxLength={300} defaultValue={value("key_message", brief.key_message)} />
      </div>
      <div className="field">
        <label htmlFor="tone">Tone</label>
        <input id="tone" name="tone" type="text" maxLength={120} defaultValue={value("tone", brief.tone)} />
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="plan_starts_on">Start date</label>
          <input id="plan_starts_on" name="starts_on" type="date" defaultValue={value("starts_on", brief.starts_on)} />
        </div>
        <div className="field">
          <label htmlFor="plan_ends_on">End date</label>
          <input id="plan_ends_on" name="ends_on" type="date" defaultValue={value("ends_on", brief.ends_on)} />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="plan_budget">
            {brief.budget.kind === "daily" ? "Budget per day" : "Total budget"} ({brief.budget.currency})
          </label>
          <input id="plan_budget" name="budget" type="number" min={0.01} step={0.01} defaultValue={value("budget", units(brief.budget.amount_minor))} />
        </div>
        <div className="field">
          <label htmlFor="plan_budget_kind">Budget type</label>
          <select id="plan_budget_kind" name="budget_kind" defaultValue={value("budget_kind", brief.budget.kind)}>
            <option value="lifetime">Lifetime</option>
            <option value="daily">Daily</option>
          </select>
        </div>
      </div>

      <h3>Timeline and cadence</h3>
      {brief.phases.map((phase, i) => (
        <fieldset key={`${phase.name}-${i}`} className="phase" aria-label={`Phase ${i + 1}`}>
          <legend>Phase {i + 1}</legend>
          <input type="hidden" name={`phases.${i}.focus`} value={value(`phases.${i}.focus`, phase.focus ?? "")} />
          <div className="field">
            <label htmlFor={`phase-${i}-name`}>Phase name</label>
            <input id={`phase-${i}-name`} name={`phases.${i}.name`} type="text" maxLength={60} defaultValue={value(`phases.${i}.name`, phase.name)} />
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor={`phase-${i}-start`}>Phase start</label>
              <input id={`phase-${i}-start`} name={`phases.${i}.starts_on`} type="date" defaultValue={value(`phases.${i}.starts_on`, phase.starts_on)} />
            </div>
            <div className="field">
              <label htmlFor={`phase-${i}-end`}>Phase end</label>
              <input id={`phase-${i}-end`} name={`phases.${i}.ends_on`} type="date" defaultValue={value(`phases.${i}.ends_on`, phase.ends_on)} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor={`phase-${i}-ads`}>Ads per week</label>
              <input id={`phase-${i}-ads`} name={`phases.${i}.ads_per_week`} type="number" min={1} max={14} defaultValue={value(`phases.${i}.ads_per_week`, String(phase.ads_per_week))} />
            </div>
            <div className="field">
              <label htmlFor={`phase-${i}-allocation`}>Phase budget</label>
              <input id={`phase-${i}-allocation`} name={`phases.${i}.allocation`} type="number" min={0.01} step={0.01} defaultValue={value(`phases.${i}.allocation`, units(phase.allocation_minor))} />
            </div>
          </div>
        </fieldset>
      ))}

      <div className="field">
        <label htmlFor="hashtags">Hashtags</label>
        <input id="hashtags" name="hashtags" type="text" defaultValue={value("hashtags", brief.hashtags.join(" "))} />
        <p className="field-hint">Separate with spaces.</p>
      </div>

      <div className="proposal-actions">
        <Link className="button-link secondary" href={`/campaigns/${campaignId}/plan`}>
          Review full plan
        </Link>
        <button type="submit" className="lilac" disabled={pending}>
          {pending ? "Saving…" : "Save and review plan"}
        </button>
      </div>
    </form>
  );
}
