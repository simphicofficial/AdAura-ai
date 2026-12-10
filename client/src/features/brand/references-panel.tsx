"use client";

import { useActionState } from "react";
import type { components } from "@/server/api-schema";
import { JobWatcher } from "@/features/shared/job-watcher";
import { formatDay } from "@/features/shared/format";
import { retryReference, saveReferences } from "./references-actions";

type References = components["schemas"]["ReferencesResponse"];
type Reference = components["schemas"]["ReferenceOut"];

const statusText: Record<Reference["status"], string> = {
  pending: "Reading",
  ready: "Ready",
  failed: "Could not read",
};

/** Competitor references for planning context (FR-021–023). Shown on Brand profile and onboarding. */
export function ReferencesPanel({ data }: { data: References }) {
  const [state, formAction, pending] = useActionState(saveReferences, { status: "idle" });
  const saved = [...data.references].sort((a, b) => a.position - b.position);
  const reading = saved.find((site) => site.status === "pending" && site.job_id);
  const inputs = Array.from({ length: data.max_references }, (_, i) => saved[i]?.url ?? "");

  return (
    <section className="card references-panel" aria-labelledby="references-title">
      <h2 id="references-title">Competitor references</h2>
      <p>Up to three public websites. AdAura reads them in the background for planning context.</p>

      {saved.length === 0 ? (
        <p className="references-empty">No competitor references yet.</p>
      ) : (
        <ul className="reference-list">
          {saved.map((site) => (
            <ReferenceRow key={site.id} site={site} canEdit={data.can_edit} />
          ))}
        </ul>
      )}
      {reading?.job_id && <JobWatcher jobId={reading.job_id} label="Reading competitor websites" />}

      {data.can_edit ? (
        <form action={formAction} className="references-form">
          <div aria-live="polite">
            {state.status === "error" && (
              <p className="form-message error" role="alert">
                {state.message}
              </p>
            )}
            {state.status === "saved" && (
              <p className="form-message success" role="status">
                References saved. They are read in the background.
              </p>
            )}
          </div>
          {inputs.map((saved, i) => {
            const error = state.fieldErrors?.[`url_${i}`];
            const url = state.values?.[`url_${i}`] ?? saved;
            return (
              <div key={`${i}-${url}`} className={error ? "field has-error" : "field"}>
                <label htmlFor={`reference-${i}`}>Competitor website {i + 1}</label>
                <input
                  id={`reference-${i}`}
                  name={`url_${i}`}
                  type="url"
                  inputMode="url"
                  placeholder="https://"
                  defaultValue={url}
                  aria-invalid={error ? "true" : undefined}
                  aria-describedby={error ? `reference-${i}-error` : undefined}
                />
                {error && (
                  <p className="field-error" id={`reference-${i}-error`}>
                    {error}
                  </p>
                )}
              </div>
            );
          })}
          <div className="editor-actions">
            <button type="submit" disabled={pending} formNoValidate>
              {pending ? "Saving…" : "Save references"}
            </button>
          </div>
        </form>
      ) : (
        <p className="form-message info" role="note">
          You have view-only access. An Owner or Editor can change competitor references.
        </p>
      )}
    </section>
  );
}

function ReferenceRow({ site, canEdit }: { site: Reference; canEdit: boolean }) {
  const [state, retryAction, pending] = useActionState(retryReference, { status: "idle" });
  return (
    <li className="reference-row">
      <div>
        <p className="reference-url">{site.url}</p>
        {site.retrieved_at && <p className="field-hint">Read {formatDay(site.retrieved_at)}</p>}
        {site.status === "failed" && (
          <>
            {site.failure_message && <p className="field-hint">{site.failure_message}</p>}
            <p className="field-hint">Campaigns can still be planned without it.</p>
          </>
        )}
        {state.status === "error" && (
          <p className="field-error" role="alert">
            {state.message}
          </p>
        )}
      </div>
      <div className="reference-actions">
        <span className={`status-badge status-${site.status}`}>{statusText[site.status]}</span>
        {canEdit && site.status === "failed" && (
          <form action={retryAction}>
            <input type="hidden" name="reference_id" value={site.id} />
            <button type="submit" className="secondary small" disabled={pending}>
              Try again
            </button>
          </form>
        )}
      </div>
    </li>
  );
}
