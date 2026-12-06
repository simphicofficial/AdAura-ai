"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { CampaignDetail } from "@/features/shared/api-types";
import { objectiveLabels, presentationLabels } from "@/features/shared/format";
import { updateCampaign } from "./actions";

const FIELDS = ["name", "objective", "product_name", "product_description", "presentation_mode"] as const;

/** The campaign's own fields (FR-095). Fields the API does not list as editable are shown as text. */
export function DetailsForm({ campaign }: { campaign: CampaignDetail }) {
  const [state, formAction, pending] = useActionState(updateCampaign, { status: "idle" });
  const editable = new Set(campaign.editable_fields);
  const original = (name: (typeof FIELDS)[number]) => campaign[name] ?? "";
  const value = (name: (typeof FIELDS)[number]) => state.values?.[name] ?? original(name);
  const locked = (name: string) => !campaign.can_edit || !editable.has(name);

  if (!campaign.can_edit) {
    return (
      <dl className="facts">
        <div>
          <dt>Objective</dt>
          <dd>{objectiveLabels[campaign.objective] ?? campaign.objective}</dd>
        </div>
        <div>
          <dt>Product or collection</dt>
          <dd>{campaign.product_name}</dd>
        </div>
        {campaign.product_description && (
          <div>
            <dt>Product description</dt>
            <dd>{campaign.product_description}</dd>
          </div>
        )}
        <div>
          <dt>Presentation</dt>
          <dd>{presentationLabels[campaign.presentation_mode] ?? campaign.presentation_mode}</dd>
        </div>
      </dl>
    );
  }

  return (
    <form action={formAction} className="campaign-form">
      <input type="hidden" name="campaign_id" value={campaign.id} />
      <input type="hidden" name="expected_revision" value={campaign.revision} />
      {FIELDS.map((name) => (
        <input key={name} type="hidden" name={`original_${name}`} value={original(name)} />
      ))}
      <div aria-live="polite">
        {state.status === "error" && (
          <p className="form-message error" role="alert">
            {state.message}{" "}
            {state.code === "stale_revision" && <Link href={`/campaigns/${campaign.id}`}>Reload</Link>}
          </p>
        )}
        {state.status === "saved" && (
          <p className="form-message success" role="status">
            Campaign details saved.
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor="name">Campaign name</label>
        <input id="name" name="name" type="text" required maxLength={120} defaultValue={value("name")} disabled={locked("name")} />
      </div>
      <div className="field">
        <label htmlFor="objective">Campaign objective</label>
        <select id="objective" name="objective" defaultValue={value("objective")} disabled={locked("objective")}>
          {Object.entries(objectiveLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="product_name">Product or collection</label>
        <input id="product_name" name="product_name" type="text" required maxLength={120} defaultValue={value("product_name")} disabled={locked("product_name")} />
      </div>
      <div className="field">
        <label htmlFor="product_description">
          Product description <span className="required-mark">(optional)</span>
        </label>
        <textarea id="product_description" name="product_description" rows={3} maxLength={2000} defaultValue={value("product_description")} disabled={locked("product_description")} />
      </div>
      <fieldset className="field choice-field" disabled={locked("presentation_mode")}>
        <legend>How should the product appear?</legend>
        {Object.entries(presentationLabels).map(([key, label]) => (
          <label key={key} className="choice">
            <input type="radio" name="presentation_mode" value={key} defaultChecked={value("presentation_mode") === key} />
            {label}
          </label>
        ))}
      </fieldset>
      <p className="field-hint">Changing the objective, product or presentation after a plan exists asks for a new plan.</p>
      <div className="editor-actions">
        <span />
        <button type="submit" className="secondary" disabled={pending}>
          {pending ? "Saving…" : "Save details"}
        </button>
      </div>
    </form>
  );
}
