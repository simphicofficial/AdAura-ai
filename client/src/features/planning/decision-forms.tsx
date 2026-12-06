"use client";

import Link from "next/link";
import { useActionState } from "react";
import { decidePlan } from "./actions";

type Props = {
  campaignId: string;
  version: number;
  fingerprint: string;
  approveKey: string;
  rejectKey: string;
};

/** G1: approve or ask for changes to the exact version and fingerprint on screen. */
export function DecisionForms({ campaignId, version, fingerprint, approveKey, rejectKey }: Props) {
  const [approveState, approveAction, approving] = useActionState(decidePlan, { status: "idle" });
  const [rejectState, rejectAction, rejecting] = useActionState(decidePlan, { status: "idle" });
  const failure = approveState.status === "error" ? approveState : rejectState.status === "error" ? rejectState : null;
  const hidden = (
    <>
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="target_version" value={version} />
      <input type="hidden" name="fingerprint" value={fingerprint} />
    </>
  );

  return (
    <div className="decision">
      <div aria-live="polite">
        {failure && (
          <p className="form-message error" role="alert">
            {failure.message}{" "}
            {(failure.code === "stale_version" || failure.code === "not_reviewable") && (
              <Link href={`/campaigns/${campaignId}/plan`}>Load the latest plan</Link>
            )}
          </p>
        )}
      </div>
      <div className="decision-actions">
        <Link className="button-link secondary" href={`/campaigns/${campaignId}`}>
          Back to editing
        </Link>
        <form action={approveAction}>
          {hidden}
          <input type="hidden" name="idempotency_key" value={approveState.nextKey ?? approveKey} />
          <input type="hidden" name="decision" value="approved" />
          <button type="submit" disabled={approving || rejecting}>
            {approving ? "Approving…" : "Approve plan"}
          </button>
        </form>
      </div>
      <details className="decision-changes">
        <summary>Ask for changes</summary>
        <form action={rejectAction} className="campaign-form">
          {hidden}
          <input type="hidden" name="idempotency_key" value={rejectState.nextKey ?? rejectKey} />
          <input type="hidden" name="decision" value="rejected" />
          <div className="field">
            <label htmlFor="feedback">What should change?</label>
            <textarea id="feedback" name="feedback" rows={3} maxLength={1000} defaultValue={rejectState.values?.feedback ?? ""} />
            <p className="field-hint">AdAura drafts a new version with your notes. The current version stays in the history.</p>
          </div>
          <div>
            <button type="submit" className="secondary" disabled={approving || rejecting}>
              {rejecting ? "Sending…" : "Ask for a new draft"}
            </button>
          </div>
        </form>
      </details>
    </div>
  );
}
