"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Save } from "lucide-react";
import { FormMessage } from "@/components/app/page";
import { SelectField } from "@/components/app/select-field";
import { SubmitButton } from "@/components/app/submit-button";
import { IconTile } from "@/components/app/sunny";
import { ArrowIcon, BackIcon, BudgetIcon, BusinessIcon, SwatchIcon, TeamIcon } from "@/components/icons";
import { FormField } from "@/components/app/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AccentField, BudgetField, MarketField } from "./brand-inputs";
import { ChoiceField } from "./choice-field";
import { CaptionExample, FinishingOverlay } from "./wizard-extras";
import { saveBrand, type BrandActionState } from "./actions";
import { defaultAccent, labelOf, type BrandField, type BrandStep } from "./fields";

export type BrandValues = Partial<Record<BrandField["name"], string | null>>;

export const requiredFields = new Set<string>([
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

/** The onboarding form's id, so its header can hold the "Save and finish later" button. */
export const wizardFormId = "brand-setup";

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

const sectionIcons = {
  1: { icon: BusinessIcon, tone: "brief" },
  2: { icon: TeamIcon, tone: "approval" },
  3: { icon: SwatchIcon, tone: "creative" },
  4: { icon: BudgetIcon, tone: "live" },
} as const;

export function BrandForm({ mode, steps, values, revision, canEdit, highlightMissing = [], step, lastStep }: Props) {
  const [state, formAction, pending] = useActionState<BrandActionState, FormData>(saveBrand, { status: "idle" });
  const wizard = mode === "wizard";

  return (
    <form id={wizard ? wizardFormId : undefined} action={formAction} className={cn("gap-6", wizard ? "flex flex-1 flex-col" : "grid")}>
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="expected_revision" value={revision} />
      {step !== undefined && <input type="hidden" name="step" value={step} />}

      <div aria-live="polite" className="empty:hidden">
        {state.status === "error" && (
          <FormMessage tone="error" role="alert">
            {state.message}{" "}
            {state.code === "stale_revision" && <Link href={wizard ? `/onboarding?step=${step}` : "/brand"}>Reload</Link>}
          </FormMessage>
        )}
        {state.status === "saved" && (
          <FormMessage tone="success" role="status">
            Brand profile saved. New campaigns will use these details.
          </FormMessage>
        )}
      </div>

      {!canEdit && (
        <FormMessage tone="info" role="note">
          You have view-only access. An Owner or Editor can change the brand profile.
        </FormMessage>
      )}

      <fieldset className={cn("grid min-w-0 disabled:opacity-70", wizard ? "gap-8" : "gap-6")} disabled={!canEdit || pending}>
        {steps.map((section) => {
          const fields = (
            <div className="grid gap-x-5 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
              {section.fields.map((field) => {
                const message =
                  state.fieldErrors?.[field.name] ??
                  (highlightMissing.includes(field.name) ? "This field is required." : undefined);
                if (wizard && field.kind === "select") {
                  return (
                    <ChoiceField
                      key={field.name}
                      id={`brand-${field.name}`}
                      name={field.name}
                      label={field.label}
                      options={field.options ?? []}
                      defaultValue={values[field.name] ?? ""}
                      required={requiredFields.has(field.name)}
                      requireInBrowser={requiredFields.has(field.name)}
                      error={message}
                      cards={field.name === "visual_treatment"}
                      otherLabel={field.otherLabel}
                      otherPlaceholder={field.otherPlaceholder}
                    />
                  );
                }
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
              {wizard && section.id === 3 && <CaptionExample language={values.copy_language ?? ""} voice={values.brand_voice ?? ""} />}
            </div>
          );
          if (wizard) return <section key={section.id} aria-label={section.title}>{fields}</section>;
          return (
            <section
              key={section.id}
              id={`section-${section.id}`}
              aria-labelledby={`section-title-${section.id}`}
              className="grid scroll-mt-24 gap-5 rounded-2xl border border-border bg-card p-5 shadow-card md:p-6"
            >
              <div className="flex items-start gap-3 border-b border-border pb-4">
                <IconTile icon={sectionIcons[section.id].icon} tone={sectionIcons[section.id].tone} />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Step {section.id} of {steps.length}</p>
                  <h2 id={`section-title-${section.id}`} className="text-[1.0625rem] font-extrabold tracking-tight">
                    {section.title}
                  </h2>
                  <p className="text-sm text-muted-foreground">{section.description}</p>
                </div>
              </div>
              {fields}
            </section>
          );
        })}
      </fieldset>

      {canEdit && wizard && (
        // Stays in view at the bottom, edge to edge.
        <div className="sticky bottom-0 z-10 mt-auto mx-[calc(50%-50vw)] flex min-h-20 items-center justify-between gap-3 border-t border-border bg-white px-[calc(50vw-50%)]">
          {step && step > 1 ? (
            <SubmitButton name="intent" value="back" variant="outline" formNoValidate>
              <BackIcon />
              Back
            </SubmitButton>
          ) : (
            <span />
          )}
          <SubmitButton name="intent" value={lastStep ? "finish" : "continue"} size="lg" pendingText={lastStep ? "Finishing…" : "Saving…"}>
            {lastStep ? "Finish setup" : "Continue"}
            <ArrowIcon />
          </SubmitButton>
        </div>
      )}
      {canEdit && wizard && <FinishingOverlay />}
      {canEdit && !wizard && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-panel px-5 py-3.5 text-panel-foreground shadow-pop">
          <p className="text-sm text-panel-muted">Changes apply to campaigns you create after saving.</p>
          <SubmitButton name="intent" value="save" variant="inverse" pendingText="Saving…">
            <Save />
            Save profile
          </SubmitButton>
        </div>
      )}
    </form>
  );
}

export function Field({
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
    control = <Textarea {...common} rows={4} maxLength={2000} placeholder={field.placeholder} defaultValue={value} className="min-h-28" />;
  } else if (field.kind === "select") {
    control = (
      <SelectField
        id={id}
        name={field.name}
        options={field.options ?? []}
        defaultValue={value}
        required={requireInBrowser}
        otherLabel={field.otherLabel}
        otherPlaceholder={field.otherPlaceholder}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
      />
    );
  } else if (field.kind === "color") {
    control = <AccentField {...common} initial={/^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : defaultAccent} />;
  } else if (field.kind === "budget") {
    control = <BudgetField {...common} initial={value} />;
  } else if (field.kind === "market") {
    control = <MarketField {...common} initial={value} placeholder={field.placeholder} />;
  } else {
    control = <Input {...common} type="text" maxLength={200} placeholder={field.placeholder} defaultValue={value} autoComplete="organization" />;
  }

  return (
    <FormField
      label={field.label}
      htmlFor={id}
      required={required}
      hint={field.hint}
      hintId={`${id}-hint`}
      error={error ? `${labelOf(field.name)}: ${error}` : undefined}
      errorId={`${id}-error`}
      className={["textarea", "color", "budget"].includes(field.kind) ? "col-span-full" : undefined}
    >
      {control}
    </FormField>
  );
}
