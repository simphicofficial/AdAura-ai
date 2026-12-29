"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import Image from "next/image";
import type { Category } from "@/features/overview/categories";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { goals, MAX_DAYS, occasionNamed, occasionRef, photoStyles, type Brief, type BriefField } from "./brief";
import { stylePhoto } from "./sample-photo";

const goalIcons: Record<string, string> = {
  sales: "M3 4h3l3 12h10l2-9H7M10 20h.1M18 20h.1",
  traffic: "M4 3l6 18 3-7 8-3zM14 14l6 6",
  engagement: "M21 11a9 9 0 0 1-12 8l-6 2 2-6a9 9 0 1 1 16-4z",
  awareness: "M3 9h4l13-5v16l-13-5H3zM7 9v6l2 6h3",
};

type Shared = {
  brief: Brief;
  set: (field: BriefField, value: string) => void;
  errors?: Record<string, string>;
  /** Fields that cannot change now. */
  locked?: readonly string[];
};

export function BriefSection({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  const id = `brief-${number}`;
  return (
    <section aria-labelledby={id} className="panel">
      <h2 id={id}>
        <span aria-hidden="true">0{number}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** One labelled field. `children` draws the control from the id, name and state it must carry. */
function Field({ name, label, optional, wide, errors = {}, locked = [], children }: { name: BriefField; label: string; optional?: boolean; wide?: boolean; children: (control: { id: string; name: string; className: string; disabled: boolean; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode } & Pick<Shared, "errors" | "locked">) {
  const error = errors[name];
  return (
    <div className={wide ? "field wide" : "field"}>
      <label htmlFor={name}>
        {label}
        {optional && " (optional)"}
      </label>
      {children({ id: name, name, className: "f", disabled: locked.includes(name), ...(error ? { "aria-invalid": true as const, "aria-describedby": `${name}-error` } : {}) })}
      {error && (
        <p id={`${name}-error`} className="problem">
          {error}
        </p>
      )}
    </div>
  );
}

/** What the campaign itself stores: name, product, objective and how the product is shown. */
export function CampaignSections({ brief, set, errors = {}, locked = [], category }: Shared & { category: Category }) {
  const shared = { errors, locked };
  const typed = (name: BriefField) => ({ value: brief[name], onChange: (e: { target: { value: string } }) => set(name, e.target.value) });
  const radio = (name: "objective" | "presentation_mode", value: string) => (
    <input type="radio" name={name} value={value} required checked={brief[name] === value} onChange={() => set(name, value)} aria-describedby={errors[name] ? `${name}-error` : undefined} />
  );
  return (
    <>
      <BriefSection number={1} title="Campaign details">
        <div className="controls">
          <Field name="name" label="Campaign name" {...shared}>
            {(control) => <input {...control} {...typed("name")} required maxLength={120} placeholder="Weekend essentials" />}
          </Field>
          <Field name="product_name" label="Product or collection" {...shared}>
            {(control) => <input {...control} {...typed("product_name")} required maxLength={120} placeholder="Leather sneakers" />}
          </Field>
          <Field name="product_description" label="Product description" optional wide {...shared}>
            {(control) => <textarea {...control} {...typed("product_description")} rows={3} maxLength={2000} placeholder="Materials, colours and what makes it special" />}
          </Field>
        </div>
      </BriefSection>

      <BriefSection number={2} title="Objective">
        <fieldset disabled={locked.includes("objective")}>
          <legend className="sr-only">Campaign objective</legend>
          <div className="options goal">
            {goals.map((goal) => (
              <label key={goal.value} className="choice">
                {radio("objective", goal.value)}
                <span className="glyph">
                  <svg viewBox="0 0 24 24" width={20} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
                    <path d={goalIcons[goal.value]} />
                  </svg>
                </span>
                <span>
                  <strong>{goal.label}</strong>
                  <span className="reason">{goal.description}</span>
                </span>
              </label>
            ))}
          </div>
          {errors.objective && (
            <p id="objective-error" className="problem">
              {errors.objective}
            </p>
          )}
        </fieldset>
      </BriefSection>

      <BriefSection number={3} title="Creative direction">
        <fieldset disabled={locked.includes("presentation_mode")}>
          <legend className="sr-only">How should we photograph the product?</legend>
          <div className="options look">
            {photoStyles.map((style) => {
              const photo = stylePhoto(brief.product_name, category, style.value);
              return (
                <label key={style.value} className="choice">
                  {radio("presentation_mode", style.value)}
                  <Image src={photo.src} alt={`${style.label} example`} width={560} height={700} className={photo.className} priority />
                  <span className="words">
                    <strong>{style.label}</strong>
                    <span className="reason">{style.description}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {errors.presentation_mode && (
            <p id="presentation_mode-error" className="problem">
              {errors.presentation_mode}
            </p>
          )}
        </fieldset>
      </BriefSection>
    </>
  );
}

/** Audience, dates and budget. They are saved with the campaign and guide its plan. */
export function PlanningSection({ brief, set, errors = {}, locked = [], occasions, currency, notes, children }: Shared & { occasions: OccurrenceOut[] | null; currency: string; notes?: boolean; children?: ReactNode }) {
  const list = useId();
  const shared = { errors, locked };
  const typed = (name: BriefField) => ({ value: brief[name], onChange: (e: { target: { value: string } }) => set(name, e.target.value) });
  const known = occasionNamed(occasions, brief.occasion);
  return (
    <BriefSection number={4} title="Audience & budget">
      <div className="controls">
        <Field name="audience" label="Target audience" optional wide {...shared}>
          {(control) => <input {...control} {...typed("audience")} maxLength={400} placeholder="Who should see this ad?" />}
        </Field>
        <Field name="platform" label="Ad platform" {...shared}>
          {(control) => (
            <select {...control} {...typed("platform")}>
              <option>Facebook</option>
            </select>
          )}
        </Field>
        <Field name="occasion" label="Occasion" optional {...shared}>
          {(control) => (
            <>
              <input {...control} {...typed("occasion")} maxLength={80} list={list} autoComplete="off" />
              <datalist id={list}>
                {occasions?.map((o) => (
                  <option key={occasionRef(o)} value={o.name} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field name="starts_on" label="Start date" {...shared}>
          {(control) => <input {...control} {...typed("starts_on")} type="date" />}
        </Field>
        <Field name="days" label="Duration in days" {...shared}>
          {(control) => <input {...control} {...typed("days")} type="number" min={1} max={MAX_DAYS} step={1} />}
        </Field>
        <Field name="budget_kind" label="Budget type" {...shared}>
          {(control) => (
            <select {...control} {...typed("budget_kind")}>
              <option value="daily">Daily</option>
              <option value="lifetime">Lifetime</option>
            </select>
          )}
        </Field>
        <Field name="budget" label={`Budget in ${currency}`} {...shared}>
          {(control) => <input {...control} {...typed("budget")} type="number" min={1} max={100_000_000} step={1} />}
        </Field>
        {notes && (
          <Field name="notes" label="Additional notes" optional wide {...shared}>
            {(control) => <input {...control} {...typed("notes")} maxLength={500} />}
          </Field>
        )}
      </div>
      <input type="hidden" name="occasion_ref" value={known ? occasionRef(known) : ""} />
      <input type="hidden" name="currency" value={currency} />
      <p className="note">Choose 1–{MAX_DAYS} days. A lifetime budget covers the entire campaign.</p>
      {children}
    </BriefSection>
  );
}

export type BrandFacts = { market: string; voice: string; language: string };

/** What the plan takes from the brand profile. */
export function FromBrand({ brand }: { brand: BrandFacts }) {
  return (
    <details className="brief-brand">
      <summary>From your brand</summary>
      {[
        ["Market", brand.market],
        ["Voice", brand.voice],
        ["Language", brand.language],
      ].map(([label, value]) => (
        <div key={label} className="stat">
          {label}
          <strong>{value || "Not set"}</strong>
        </div>
      ))}
      <Link href="/brand">Edit brand →</Link>
    </details>
  );
}
