"use client";

import { useActionState } from "react";
import type { BusinessSettingsOut, OccurrenceOut } from "@/features/shared/api-types";
import { addOccasion, removeOccasion, saveBusinessSettings, setOverride } from "./actions";
import { regionNames } from "./month";

function Message({ state, saved }: { state: { status: string; message?: string }; saved?: string }) {
  return (
    <div aria-live="polite">
      {state.status === "error" && (
        <p className="form-message error" role="alert">
          {state.message}
        </p>
      )}
      {state.status === "saved" && saved && (
        <p className="form-message success" role="status">
          {saved}
        </p>
      )}
    </div>
  );
}

/** A business-only planning date for an estimated occasion (FR-034). */
export function OverrideForm({ occasion }: { occasion: OccurrenceOut }) {
  const [state, formAction, pending] = useActionState(setOverride, { status: "idle" });
  const error = state.fieldErrors?.date;
  return (
    <form action={formAction} className="campaign-form override-form">
      <input type="hidden" name="occasion_id" value={occasion.occasion_id} />
      <input type="hidden" name="occurrence" value={occasion.occurrence} />
      <Message state={state} />
      <div className={error ? "field has-error" : "field"}>
        <label htmlFor="override-date">Planning date</label>
        <input
          id="override-date"
          name="date"
          type="date"
          required
          defaultValue={state.values?.date ?? occasion.date}
          aria-invalid={error ? true : undefined}
          aria-describedby="override-hint"
        />
        <p className="field-hint" id="override-hint">
          Move it up to 3 days from the estimate to match your local announcement. Other businesses keep their own date.
        </p>
      </div>
      <div className="override-actions">
        <button type="submit" name="intent" value="set" className="lilac small" disabled={pending}>
          Save date
        </button>
        {occasion.source === "override" && (
          <button type="submit" name="intent" value="clear" className="secondary small" disabled={pending} formNoValidate>
            Use the estimate
          </button>
        )}
      </div>
    </form>
  );
}

export function RemoveOccasionForm({ occasionId }: { occasionId: string }) {
  const [state, formAction, pending] = useActionState(removeOccasion, { status: "idle" });
  return (
    <form action={formAction}>
      <input type="hidden" name="occasion_id" value={occasionId} />
      <Message state={state} />
      <button type="submit" className="secondary small" disabled={pending}>
        Remove occasion
      </button>
    </form>
  );
}

/** A custom occasion owned by this business (FR-035). */
export function AddOccasionForm({ idempotencyKey }: { idempotencyKey: string }) {
  const [state, formAction, pending] = useActionState(addOccasion, { status: "idle" });
  const v = (name: string) => state.values?.[name] ?? "";
  const err = (name: string) => state.fieldErrors?.[name];
  return (
    <details className="add-occasion">
      <summary className="button-link">Add occasion</summary>
      <form action={formAction} className="campaign-form card" aria-label="Add occasion">
        <input type="hidden" name="idempotency_key" value={state.nextKey ?? idempotencyKey} />
        <Message state={state} saved="Occasion added." />
        <div className={err("name") ? "field has-error" : "field"}>
          <label htmlFor="occasion-name">Occasion name</label>
          <input id="occasion-name" name="name" type="text" required maxLength={80} defaultValue={v("name")} />
          {err("name") && <p className="field-error">{err("name")}</p>}
        </div>
        <div className="field-row">
          <div className={err("starts_on") ? "field has-error" : "field"}>
            <label htmlFor="occasion-start">Date</label>
            <input id="occasion-start" name="starts_on" type="date" required defaultValue={v("starts_on")} />
            {err("starts_on") && <p className="field-error">{err("starts_on")}</p>}
          </div>
          <div className="field">
            <label htmlFor="occasion-end">
              Ends <span className="required-mark">(optional)</span>
            </label>
            <input id="occasion-end" name="ends_on" type="date" defaultValue={v("ends_on")} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="occasion-tags">Hashtags</label>
          <input id="occasion-tags" name="hashtags" type="text" defaultValue={v("hashtags")} />
          <p className="field-hint">Up to five, separated by spaces.</p>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="occasion-region">Region</label>
            <select id="occasion-region" name="region" defaultValue={v("region")}>
              <option value="">All regions</option>
              {Object.entries(regionNames).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="occasion-lead">Reminder lead (days)</label>
            <input id="occasion-lead" name="lead_days" type="number" min={1} max={60} defaultValue={v("lead_days") || "14"} />
          </div>
        </div>
        <div>
          <button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save occasion"}
          </button>
        </div>
      </form>
    </details>
  );
}

/** Region and timezone decide which occasions appear and what "today" is (Owner only). */
export function SettingsForm({ settings }: { settings: BusinessSettingsOut }) {
  const [state, formAction, pending] = useActionState(saveBusinessSettings, { status: "idle" });
  const tzError = state.fieldErrors?.timezone;
  return (
    <section className="card" aria-labelledby="settings-title">
      <h2 id="settings-title">Region and timezone</h2>
      <form action={formAction} className="campaign-form">
        <input type="hidden" name="expected_revision" value={settings.revision} />
        <Message state={state} saved="Settings saved." />
        <div className="field">
          <label htmlFor="settings-region">Business region</label>
          <select id="settings-region" name="region" defaultValue={state.values?.region ?? settings.region}>
            {Object.entries(regionNames).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className={tzError ? "field has-error" : "field"}>
          <label htmlFor="settings-timezone">Timezone</label>
          <input id="settings-timezone" name="timezone" type="text" defaultValue={state.values?.timezone ?? settings.timezone} />
          {tzError && <p className="field-error">{tzError}</p>}
        </div>
        <div>
          <button type="submit" className="secondary small" disabled={pending}>
            Save settings
          </button>
        </div>
      </form>
    </section>
  );
}
