"use client";

import { Save } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { FormMessage } from "@/components/app/page";
import { FieldRow, FormField } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { PlanOut } from "@/features/shared/api-types";
import { PLACEMENT } from "@/features/shared/format";
import { editPlan } from "./actions";
import { BudgetHero } from "./budget-hero";

/** Minor units as currency units for an input, keeping any part unit (2400050 → "24000.5"). */
const units = (minor: number) => String(minor / 100);

/** The editable proposal (FR-029): every field of the newest plan version, saved as a new version. */
export function ProposalForm({ campaignId, plan }: { campaignId: string; plan: PlanOut }) {
  const [state, formAction, pending] = useActionState(editPlan, { status: "idle" });
  const brief = plan.brief;
  const value = (name: string, fallback: string) => state.values?.[name] ?? fallback;
  const problems = Object.values(state.fieldErrors ?? {});

  return (
    <form action={formAction} className="grid gap-4">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="version" value={plan.version} />
      <input type="hidden" name="currency" value={brief.budget.currency} />
      <input type="hidden" name="phase_count" value={brief.phases.length} />

      <BudgetHero plan={plan} amountMinor={brief.total_minor}>
        <p className="mt-1 text-xs text-panel-muted">
          {PLACEMENT} · {brief.budget.kind === "daily" ? "daily budget" : "lifetime budget"} · version {plan.version}
        </p>
      </BudgetHero>

      <div aria-live="polite" className="empty:hidden">
        {state.status === "error" && (
          <FormMessage tone="error" role="alert">
            <p>
              {state.message}{" "}
              {(state.code === "stale_version" || state.code === "not_reviewable") && <Link href={`/campaigns/${campaignId}`}>Reload</Link>}
            </p>
            {problems.length > 0 && (
              <ul className="list-disc pl-4">
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
          </FormMessage>
        )}
      </div>

      <FormField label="Audience" htmlFor="audience">
        <Input id="audience" name="audience" type="text" maxLength={500} defaultValue={value("audience", brief.audience)} />
      </FormField>
      <FormField label="Key message" htmlFor="key_message">
        <Input id="key_message" name="key_message" type="text" maxLength={300} defaultValue={value("key_message", brief.key_message)} />
      </FormField>
      <FormField label="Tone" htmlFor="tone">
        <Input id="tone" name="tone" type="text" maxLength={120} defaultValue={value("tone", brief.tone)} />
      </FormField>
      <FieldRow>
        <FormField label="Start date" htmlFor="plan_starts_on">
          <Input id="plan_starts_on" name="starts_on" type="date" defaultValue={value("starts_on", brief.starts_on)} />
        </FormField>
        <FormField label="End date" htmlFor="plan_ends_on">
          <Input id="plan_ends_on" name="ends_on" type="date" defaultValue={value("ends_on", brief.ends_on)} />
        </FormField>
      </FieldRow>
      <FieldRow>
        <FormField label={`${brief.budget.kind === "daily" ? "Budget per day" : "Total budget"} (${brief.budget.currency})`} htmlFor="plan_budget">
          <Input id="plan_budget" name="budget" type="number" min={0.01} step={0.01} defaultValue={value("budget", units(brief.budget.amount_minor))} />
        </FormField>
        <FormField label="Budget type" htmlFor="plan_budget_kind">
          <NativeSelect id="plan_budget_kind" name="budget_kind" key={value("budget_kind", brief.budget.kind)} defaultValue={value("budget_kind", brief.budget.kind)}>
            <NativeSelectOption value="lifetime">Lifetime</NativeSelectOption>
            <NativeSelectOption value="daily">Daily</NativeSelectOption>
          </NativeSelect>
        </FormField>
      </FieldRow>

      <h3 className="mt-2 text-sm font-semibold">Timeline and cadence</h3>
      {brief.phases.map((phase, i) => (
        <fieldset key={`${phase.name}-${i}`} className="grid gap-3 rounded-lg border bg-muted/30 p-4" aria-label={`Phase ${i + 1}`}>
          <legend className="px-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Phase {i + 1}</legend>
          <input type="hidden" name={`phases.${i}.focus`} value={value(`phases.${i}.focus`, phase.focus ?? "")} />
          <FormField label="Phase name" htmlFor={`phase-${i}-name`}>
            <Input id={`phase-${i}-name`} name={`phases.${i}.name`} type="text" maxLength={60} defaultValue={value(`phases.${i}.name`, phase.name)} />
          </FormField>
          <FieldRow>
            <FormField label="Phase start" htmlFor={`phase-${i}-start`}>
              <Input id={`phase-${i}-start`} name={`phases.${i}.starts_on`} type="date" defaultValue={value(`phases.${i}.starts_on`, phase.starts_on)} />
            </FormField>
            <FormField label="Phase end" htmlFor={`phase-${i}-end`}>
              <Input id={`phase-${i}-end`} name={`phases.${i}.ends_on`} type="date" defaultValue={value(`phases.${i}.ends_on`, phase.ends_on)} />
            </FormField>
          </FieldRow>
          <FieldRow>
            <FormField label="Ads per week" htmlFor={`phase-${i}-ads`}>
              <Input id={`phase-${i}-ads`} name={`phases.${i}.ads_per_week`} type="number" min={1} max={14} defaultValue={value(`phases.${i}.ads_per_week`, String(phase.ads_per_week))} />
            </FormField>
            <FormField label="Phase budget" htmlFor={`phase-${i}-allocation`}>
              <Input id={`phase-${i}-allocation`} name={`phases.${i}.allocation`} type="number" min={0.01} step={0.01} defaultValue={value(`phases.${i}.allocation`, units(phase.allocation_minor))} />
            </FormField>
          </FieldRow>
        </fieldset>
      ))}

      <FormField label="Hashtags" htmlFor="hashtags" hint="Separate with spaces.">
        <Input id="hashtags" name="hashtags" type="text" defaultValue={value("hashtags", brief.hashtags.join(" "))} />
      </FormField>

      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button asChild variant="outline">
          <Link href={`/campaigns/${campaignId}/plan`}>Review full plan</Link>
        </Button>
        <Button type="submit" loading={pending} loadingText="Saving…">
          <Save />
          Save and review plan
        </Button>
      </div>
    </form>
  );
}
