"use client";

import { Save } from "lucide-react";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { FieldRow, FormField } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { PlanOut } from "@/features/shared/api-types";
import { toMinor } from "@/features/shared/format";
import { sending } from "@/features/shared/sending";
import { editPlan } from "./actions";
import { editErrors } from "./edit-errors";
import { phaseField } from "./fields";
import { MAX_BUDGET } from "./hints";
import { PlanRefusal } from "./plan-refusal";
import { PlanTotals } from "./plan-totals";
import { fitPhases } from "./split";

type Typed = Record<string, string>;

/** Minor units as currency units for an input, keeping any part unit (2400050 → "24000.5"). */
const units = (minor: number) => String(minor / 100);

const sendEdit = sending(editPlan);

const errorId = (name: string) => `plan-${name}-error`;

function typedFrom(brief: PlanOut["brief"]): Typed {
  const typed: Typed = {
    audience: brief.audience,
    key_message: brief.key_message,
    tone: brief.tone,
    starts_on: brief.starts_on,
    ends_on: brief.ends_on,
    budget: units(brief.budget.amount_minor),
    budget_kind: brief.budget.kind,
    hashtags: brief.hashtags.join(" "),
  };
  brief.phases.forEach((phase, i) => {
    typed[phaseField(i, "name")] = phase.name;
    typed[phaseField(i, "focus")] = phase.focus ?? "";
    typed[phaseField(i, "starts_on")] = phase.starts_on;
    typed[phaseField(i, "ends_on")] = phase.ends_on;
    typed[phaseField(i, "ads_per_week")] = String(phase.ads_per_week);
    typed[phaseField(i, "allocation")] = units(phase.allocation_minor);
  });
  return typed;
}

/**
 * The editable plan (FR-029): every field of the newest version, saved as a new version. Used in the
 * campaign brief and in the plan screen's Edit plan dialog.
 */
export function ProposalForm({
  campaignId,
  plan,
  submitLabel,
  secondary,
}: {
  campaignId: string;
  plan: PlanOut;
  submitLabel: string;
  /** The button beside Save: a way out of the form. */
  secondary: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(sendEdit, { status: "idle" });
  const brief = plan.brief;
  const { currency } = brief.budget;
  const [typed, setTyped] = useState(() => typedFrom(brief));
  const refusal = editErrors(state.code, state.fieldErrors ?? {});
  const marked = Object.keys(refusal.fields).length > 0;

  // The form is longer than the screen, so a refusal leads to the first field to correct.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "error") form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [state]);

  const field = (name: string) => ({
    name,
    value: typed[name],
    "aria-invalid": refusal.fields[name] ? true : undefined,
    "aria-describedby": refusal.fields[name] ? errorId(name) : undefined,
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setTyped((current) => ({ ...current, [name]: value }));
    },
  });

  const problem = (name: string) => ({ error: refusal.fields[name], errorId: errorId(name) });

  const phases = brief.phases.map((_, i) => ({
    starts_on: typed[phaseField(i, "starts_on")],
    ends_on: typed[phaseField(i, "ends_on")],
    allocation_minor: toMinor(typed[phaseField(i, "allocation")]) ?? 0,
  }));

  function fit(totalMinor: number) {
    // The shares come from the saved plan, so fitting twice gives the same answer.
    const fitted = fitPhases(brief.phases, typed.starts_on, typed.ends_on, totalMinor);
    if (!fitted) return;
    const next: Typed = {};
    fitted.forEach((phase, i) => {
      next[phaseField(i, "starts_on")] = phase.starts_on;
      next[phaseField(i, "ends_on")] = phase.ends_on;
      next[phaseField(i, "allocation")] = units(phase.allocation_minor);
    });
    setTyped((current) => ({ ...current, ...next }));
  }

  // Sent by hand: React clears a form after its action, which would drop a refused edit.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form ref={form} action={formAction} onSubmit={submit} className="grid gap-4">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="version" value={plan.version} />
      <input type="hidden" name="currency" value={currency} />
      <input type="hidden" name="phase_count" value={brief.phases.length} />

      <FormField label="Audience" htmlFor="audience" {...problem("audience")}>
        <Input id="audience" type="text" maxLength={500} required {...field("audience")} />
      </FormField>
      <FormField label="Key message" htmlFor="key_message" {...problem("key_message")}>
        <Input id="key_message" type="text" maxLength={300} required {...field("key_message")} />
      </FormField>
      <FieldRow>
        <FormField label="Tone" htmlFor="tone" {...problem("tone")}>
          <Input id="tone" type="text" maxLength={120} required {...field("tone")} />
        </FormField>
        <FormField label="Hashtags" htmlFor="hashtags" hint="Separate with spaces." {...problem("hashtags")}>
          <Input id="hashtags" type="text" {...field("hashtags")} />
        </FormField>
      </FieldRow>
      <FieldRow>
        <FormField label="Start date" htmlFor="plan_starts_on" {...problem("starts_on")}>
          <Input id="plan_starts_on" type="date" required {...field("starts_on")} />
        </FormField>
        <FormField label="End date" htmlFor="plan_ends_on" {...problem("ends_on")}>
          <Input id="plan_ends_on" type="date" required {...field("ends_on")} />
        </FormField>
      </FieldRow>
      <FieldRow>
        <FormField label={`${typed.budget_kind === "daily" ? "Budget per day" : "Total budget"} (${currency})`} htmlFor="plan_budget" {...problem("budget")}>
          <Input id="plan_budget" type="number" min={0.01} max={MAX_BUDGET} step={0.01} required {...field("budget")} />
        </FormField>
        <FormField label="Budget type" htmlFor="plan_budget_kind" {...problem("budget_kind")}>
          <NativeSelect id="plan_budget_kind" {...field("budget_kind")}>
            <NativeSelectOption value="lifetime">Lifetime</NativeSelectOption>
            <NativeSelectOption value="daily">Daily</NativeSelectOption>
          </NativeSelect>
        </FormField>
      </FieldRow>

      <PlanTotals
        startsOn={typed.starts_on}
        endsOn={typed.ends_on}
        amountMinor={toMinor(typed.budget) ?? 0}
        daily={typed.budget_kind === "daily"}
        currency={currency}
        phases={phases}
        onFit={fit}
      />

      {brief.phases.map((_, i) => (
        <fieldset key={i} className="grid min-w-0 gap-3 rounded-2xl border p-4" aria-label={`Phase ${i + 1}`}>
          <legend className="px-1.5 text-[11px] font-semibold tracking-[0.12em] text-rusty-spice uppercase">Phase {i + 1}</legend>
          <input type="hidden" name={phaseField(i, "focus")} value={typed[phaseField(i, "focus")]} />
          <FormField label="Phase name" htmlFor={`phase-${i}-name`} {...problem(phaseField(i, "name"))}>
            <Input id={`phase-${i}-name`} type="text" maxLength={60} required {...field(phaseField(i, "name"))} />
          </FormField>
          <FieldRow>
            <FormField label="Phase start" htmlFor={`phase-${i}-start`} {...problem(phaseField(i, "starts_on"))}>
              <Input id={`phase-${i}-start`} type="date" required {...field(phaseField(i, "starts_on"))} />
            </FormField>
            <FormField label="Phase end" htmlFor={`phase-${i}-end`} {...problem(phaseField(i, "ends_on"))}>
              <Input id={`phase-${i}-end`} type="date" required {...field(phaseField(i, "ends_on"))} />
            </FormField>
          </FieldRow>
          <FieldRow>
            <FormField label="Ads per week" htmlFor={`phase-${i}-ads`} {...problem(phaseField(i, "ads_per_week"))}>
              <Input id={`phase-${i}-ads`} type="number" min={1} max={14} required {...field(phaseField(i, "ads_per_week"))} />
            </FormField>
            <FormField label="Phase budget" htmlFor={`phase-${i}-allocation`} {...problem(phaseField(i, "allocation"))}>
              <Input id={`phase-${i}-allocation`} type="number" min={0.01} step={0.01} required {...field(phaseField(i, "allocation"))} />
            </FormField>
          </FieldRow>
        </fieldset>
      ))}

      {/* Beside the button that was pressed: the form is longer than the screen. */}
      {!pending && (
        <PlanRefusal state={marked ? { ...state, message: "Check the highlighted fields and try again." } : state} campaignId={campaignId}>
          {refusal.whole.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </PlanRefusal>
      )}

      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        {secondary}
        <Button type="submit" loading={pending} loadingText="Saving…">
          <Save />
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
