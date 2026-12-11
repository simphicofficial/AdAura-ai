"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { BudgetIcon, BusinessIcon, SwatchIcon, TeamIcon } from "@/components/icons";
import { FormField } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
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
    <form action={formAction} className="grid gap-6">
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

      <fieldset className="grid min-w-0 gap-8 disabled:opacity-70" disabled={!canEdit || pending}>
        {steps.map((section, index) => (
          <section key={section.id} className="grid gap-5" id={`section-${section.id}`} aria-labelledby={`section-title-${section.id}`}>
            {!wizard && (
              <>
                {index > 0 && <Separator />}
                <div className="flex items-start gap-3">
                  <IconTile icon={sectionIcons[section.id].icon} tone={sectionIcons[section.id].tone} />
                  <div className="space-y-1">
                    <SectionTitle id={`section-title-${section.id}`}>{section.title}</SectionTitle>
                    <p className="text-sm text-muted-foreground">{section.description}</p>
                  </div>
                </div>
              </>
            )}
            <div className="grid gap-5 md:grid-cols-2">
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
        <div className="flex items-center justify-between gap-3 border-t pt-5">
          {step && step > 1 ? (
            <Button type="submit" name="intent" value="back" variant="outline" formNoValidate>
              Back
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" name="intent" value={lastStep ? "finish" : "continue"} size="lg" disabled={pending}>
            {lastStep ? "Finish setup" : "Continue"}
          </Button>
        </div>
      )}
      {canEdit && wizard && (
        <p className="text-sm text-muted-foreground">
          <Button type="submit" name="intent" value="skip" variant="link" className="h-auto px-0" formNoValidate>
            Skip for now
          </Button>{" "}
          <span>Your answers so far are saved and you can resume from the desk.</span>
        </p>
      )}
      {canEdit && !wizard && (
        <div className="flex justify-end border-t pt-5">
          <Button type="submit" name="intent" value="save" disabled={pending}>
            {pending ? "Saving…" : "Save profile"}
          </Button>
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
    control = <Textarea {...common} rows={4} maxLength={2000} placeholder={field.placeholder} defaultValue={value} />;
  } else if (field.kind === "select") {
    // A stored value outside the offered list stays selectable, so an edit never drops it silently.
    const known = field.options?.some((option) => option.value === value);
    control = (
      <NativeSelect {...common} defaultValue={value}>
        <NativeSelectOption value="">Select…</NativeSelectOption>
        {!known && value && <NativeSelectOption value={value}>{value}</NativeSelectOption>}
        {field.options?.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    );
  } else if (field.kind === "color") {
    control = <ColorControl {...common} initial={/^#[0-9a-f]{6}$/i.test(value) ? value : defaultAccent} />;
  } else if (field.kind === "number") {
    control = (
      <Input {...common} type="number" inputMode="decimal" min={0} step="0.01" placeholder={field.placeholder} defaultValue={value} />
    );
  } else {
    control = <Input {...common} type="text" maxLength={200} placeholder={field.placeholder} defaultValue={value} />;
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
      className={field.kind === "textarea" ? "md:col-span-2" : undefined}
    >
      {control}
    </FormField>
  );
}

function ColorControl({ initial, ...props }: { initial: string; id: string; name: string } & Record<string, unknown>) {
  const [color, setColor] = useState(initial);
  return (
    <div className="flex items-center gap-3">
      <input
        {...props}
        type="color"
        value={color}
        onChange={(event) => setColor(event.target.value)}
        className="h-10 w-14 cursor-pointer rounded-lg border border-input bg-card p-1 shadow-xs"
      />
      <output htmlFor={props.id} className="font-mono text-sm text-muted-foreground tabular-nums">
        {color}
      </output>
    </div>
  );
}
