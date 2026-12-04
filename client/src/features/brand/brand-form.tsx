"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { saveBrand, type BrandActionState } from "./actions";
import { defaultAccent, labelOf, type BrandField, type BrandStep } from "./fields";

export type BrandValues = Partial<Record<BrandField["name"], string | null>>;

const requiredFields = new Set<string>([
  "brand_name",
  "fashion_category",
  "product_description",
  "target_audience",
  "primary_market",
  "copy_language",
  "brand_voice",
  "visual_treatment",
  "monthly_budget",
]);

type Props = {
  mode: "wizard" | "editor";
  steps: BrandStep[];
  values: BrandValues;
  revision: number;
  canEdit: boolean;
  /** Required fields the API still reports as missing, shown as errors after a failed finish. */
  highlightMissing?: string[];
  /** Onboarding only: the step being edited and whether it is the last one. */
  step?: number;
  lastStep?: boolean;
};

export function BrandForm({ mode, steps, values, revision, canEdit, highlightMissing = [], step, lastStep }: Props) {
  const [state, formAction, pending] = useActionState<BrandActionState, FormData>(saveBrand, { status: "idle" });
  const wizard = mode === "wizard";

  return (
    <form action={formAction} className="brand-form">
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="expected_revision" value={revision} />
      {step !== undefined && <input type="hidden" name="step" value={step} />}

      <div aria-live="polite">
        {state.status === "error" && (
          <p className="form-message error" role="alert">
            {state.message}{" "}
            {state.code === "stale_revision" && <Link href={wizard ? `/onboarding?step=${step}` : "/brand"}>Reload</Link>}
          </p>
        )}
        {state.status === "saved" && (
          <p className="form-message success" role="status">
            Brand profile saved. New campaigns will use these details.
          </p>
        )}
      </div>

      {!canEdit && (
        <p className="form-message info" role="note">
          You have view-only access. An Owner or Editor can change the brand profile.
        </p>
      )}

      <fieldset className="brand-fieldset" disabled={!canEdit || pending}>
        {steps.map((section) => (
          <section key={section.id} className="brand-section" id={`section-${section.id}`} aria-labelledby={`section-title-${section.id}`}>
            {!wizard && (
              <>
                <h2 id={`section-title-${section.id}`}>{section.title}</h2>
                <p className="brand-section-note">{section.description}</p>
              </>
            )}
            <div className="brand-fields">
              {section.fields.map((field) => {
                const message =
                  state.fieldErrors?.[field.name] ??
                  (highlightMissing.includes(field.name) ? "This field is required." : undefined);
                return (
                  <Field
                    key={field.name}
                    field={field}
                    value={values[field.name] ?? ""}
                    error={message}
                    required={requiredFields.has(field.name)}
                    requireInBrowser={wizard && requiredFields.has(field.name)}
                  />
                );
              })}
            </div>
          </section>
        ))}
      </fieldset>

      {canEdit && wizard && (
        <div className="wizard-actions">
          {step && step > 1 ? (
            <button type="submit" name="intent" value="back" className="secondary" formNoValidate>
              Back
            </button>
          ) : (
            <span />
          )}
          <button type="submit" name="intent" value={lastStep ? "finish" : "continue"} disabled={pending}>
            {lastStep ? "Finish setup" : "Continue"}
          </button>
        </div>
      )}
      {canEdit && wizard && (
        <p className="wizard-skip">
          <button type="submit" name="intent" value="skip" className="text-button" formNoValidate>
            Skip for now
          </button>{" "}
          <span>Your answers so far are saved and you can resume from the desk.</span>
        </p>
      )}
      {canEdit && !wizard && (
        <div className="editor-actions">
          <button type="submit" name="intent" value="save" disabled={pending}>
            {pending ? "Saving…" : "Save profile"}
          </button>
        </div>
      )}
    </form>
  );
}

function Field({
  field,
  value,
  error,
  required,
  requireInBrowser,
}: {
  field: BrandField;
  value: string;
  error?: string;
  required: boolean;
  requireInBrowser: boolean;
}) {
  const id = `brand-${field.name}`;
  const describedBy = [error ? `${id}-error` : "", field.hint ? `${id}-hint` : ""].filter(Boolean).join(" ") || undefined;
  const common = {
    id,
    name: field.name,
    "aria-describedby": describedBy,
    "aria-invalid": error ? true : undefined,
    required: requireInBrowser,
  };

  let control;
  if (field.kind === "textarea") {
    control = <textarea {...common} rows={4} maxLength={2000} placeholder={field.placeholder} defaultValue={value} />;
  } else if (field.kind === "select") {
    // A stored value outside the offered list stays selectable, so an edit never drops it silently.
    const known = field.options?.some((option) => option.value === value);
    control = (
      <select {...common} defaultValue={value}>
        <option value="">Select…</option>
        {!known && value && <option value={value}>{value}</option>}
        {field.options?.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === "color") {
    control = <ColorControl {...common} initial={/^#[0-9a-f]{6}$/i.test(value) ? value : defaultAccent} />;
  } else if (field.kind === "number") {
    control = (
      <input {...common} type="number" inputMode="decimal" min={0} step="0.01" placeholder={field.placeholder} defaultValue={value} />
    );
  } else {
    control = <input {...common} type="text" maxLength={200} placeholder={field.placeholder} defaultValue={value} />;
  }

  return (
    <div className={error ? "field has-error" : "field"}>
      <label htmlFor={id}>
        {field.label}
        {required && <span className="required-mark"> (required)</span>}
      </label>
      {control}
      {field.hint && (
        <p className="field-hint" id={`${id}-hint`}>
          {field.hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {labelOf(field.name)}: {error}
        </p>
      )}
    </div>
  );
}

function ColorControl({ initial, ...props }: { initial: string; id: string; name: string } & Record<string, unknown>) {
  const [color, setColor] = useState(initial);
  return (
    <div className="color-control">
      <input {...props} type="color" value={color} onChange={(event) => setColor(event.target.value)} />
      <output htmlFor={props.id}>{color}</output>
    </div>
  );
}
