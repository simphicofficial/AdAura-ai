"use client";

import { useActionState } from "react";
import type { PrefillOut } from "@/features/shared/api-types";
import { objectiveLabels, PLACEMENT, presentationLabels } from "@/features/shared/format";
import { createCampaign } from "./actions";

const sourceText: Record<string, string> = {
  history: "From your last campaign",
  brand: "From your brand profile",
};

type Props = {
  prefill: PrefillOut;
  idempotencyKey: string;
  /** `occasion_id|occurrence` chosen on the calendar, carried to the brief. */
  occasion?: string;
  occasionName?: string;
};

/** New campaign with fast-launch values the member can confirm or change (FR-024, FR-032). */
export function CreateCampaignForm({ prefill, idempotencyKey, occasion, occasionName }: Props) {
  const [state, formAction, pending] = useActionState(createCampaign, { status: "idle" });
  const value = (name: "name" | "objective" | "product_name" | "product_description" | "presentation_mode") =>
    state.values?.[name] ?? prefill[name] ?? "";
  const hint = (name: string) => {
    const source = prefill.sources[name];
    return source ? <p className="field-hint">{sourceText[source] ?? source}</p> : null;
  };
  const error = (name: string) =>
    state.fieldErrors?.[name] ? (
      <p className="field-error" id={`${name}-error`}>
        {state.fieldErrors[name]}
      </p>
    ) : null;
  const invalid = (name: string) => (state.fieldErrors?.[name] ? { "aria-invalid": true, "aria-describedby": `${name}-error` } : {});

  return (
    <form action={formAction} className="campaign-form">
      <input type="hidden" name="idempotency_key" value={state.nextKey ?? idempotencyKey} />
      {occasion && <input type="hidden" name="occasion" value={occasion} />}
      <div aria-live="polite">
        {state.status === "error" && (
          <p className="form-message error" role="alert">
            {state.message}
          </p>
        )}
      </div>
      {occasionName && <p className="form-message info">Planning for {occasionName}. You choose the dates on the next step.</p>}

      <div className={state.fieldErrors?.name ? "field has-error" : "field"}>
        <label htmlFor="name">Campaign name</label>
        <input id="name" name="name" type="text" required maxLength={120} defaultValue={value("name")} {...invalid("name")} />
        {error("name")}
      </div>
      <div className={state.fieldErrors?.objective ? "field has-error" : "field"}>
        <label htmlFor="objective">Campaign objective</label>
        <select id="objective" name="objective" required defaultValue={value("objective")} {...invalid("objective")}>
          <option value="">Select…</option>
          {Object.entries(objectiveLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        {hint("objective")}
        {error("objective")}
      </div>
      <div className={state.fieldErrors?.product_name ? "field has-error" : "field"}>
        <label htmlFor="product_name">Product or collection</label>
        <input id="product_name" name="product_name" type="text" required maxLength={120} defaultValue={value("product_name")} {...invalid("product_name")} />
        {hint("product_name")}
        {error("product_name")}
      </div>
      <div className="field">
        <label htmlFor="product_description">
          Product description <span className="required-mark">(optional)</span>
        </label>
        <textarea id="product_description" name="product_description" rows={3} maxLength={2000} defaultValue={value("product_description")} />
        {hint("product_description")}
      </div>
      <fieldset className="field choice-field">
        <legend>How should the product appear?</legend>
        {Object.entries(presentationLabels).map(([key, label]) => (
          <label key={key} className="choice">
            <input type="radio" name="presentation_mode" value={key} required defaultChecked={value("presentation_mode") === key} />
            {label}
          </label>
        ))}
        {hint("presentation_mode")}
        {error("presentation_mode")}
      </fieldset>
      <div className="placement-line">
        <span className="eyebrow">Placement</span>
        <span>{PLACEMENT}</span>
      </div>
      <div className="editor-actions">
        <span />
        <button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create draft"}
        </button>
      </div>
    </form>
  );
}
