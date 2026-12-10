"use client";

import { useActionState } from "react";
import { formatDay } from "@/features/shared/format";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { requestPlan } from "./actions";

type Props = {
  campaignId: string;
  occasions: OccurrenceOut[];
  /** `occasion_id|occurrence` to preselect, for example from the calendar. */
  occasion?: string;
  idempotencyKey: string;
  retry: boolean;
};

/** Optional guidance for the planner, then one request for a draft (FR-025–028). */
export function RequestPlanForm({ campaignId, occasions, occasion, idempotencyKey, retry }: Props) {
  const [state, formAction, pending] = useActionState(requestPlan, { status: "idle" });
  const value = (name: string, fallback = "") => state.values?.[name] ?? fallback;

  return (
    <form action={formAction} className="campaign-form plan-request">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="idempotency_key" value={state.nextKey ?? idempotencyKey} />
      <div aria-live="polite">
        {state.status === "error" && (
          <p className="form-message error" role="alert">
            {state.message}
          </p>
        )}
      </div>
      <p className="panel-note">Everything here is optional. AdAura fills the gaps from your brand profile.</p>
      <div className="field">
        <label htmlFor="occasion">Occasion</label>
        <select id="occasion" name="occasion" defaultValue={value("occasion", occasion ?? "")}>
          <option value="">No occasion</option>
          {occasions.map((o) => (
            <option key={`${o.occasion_id}|${o.occurrence}`} value={`${o.occasion_id}|${o.occurrence}`}>
              {o.name} · {formatDay(o.date)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="starts_on">Start date</label>
        <input id="starts_on" name="starts_on" type="date" defaultValue={value("starts_on")} />
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="budget">Budget</label>
          <input id="budget" name="budget" type="number" min={1} step={1} inputMode="numeric" defaultValue={value("budget")} />
        </div>
        <div className="field">
          <label htmlFor="currency">Currency</label>
          <select id="currency" name="currency" defaultValue={value("currency", "PKR")}>
            {["PKR", "INR", "BDT", "USD"].map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </div>
      </div>
      <fieldset className="field choice-field">
        <legend>Budget type</legend>
        <label className="choice">
          <input type="radio" name="budget_kind" value="lifetime" defaultChecked={value("budget_kind", "lifetime") === "lifetime"} />
          Lifetime budget
        </label>
        <label className="choice">
          <input type="radio" name="budget_kind" value="daily" defaultChecked={value("budget_kind") === "daily"} />
          Daily budget
        </label>
      </fieldset>
      <div className="field">
        <label htmlFor="notes">Notes for the planner</label>
        <textarea id="notes" name="notes" rows={2} maxLength={1000} defaultValue={value("notes")} />
      </div>
      <button type="submit" disabled={pending}>
        {pending ? "Requesting…" : retry ? "Draft the plan again" : "Draft the plan"}
      </button>
    </form>
  );
}
