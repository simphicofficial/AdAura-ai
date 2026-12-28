"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/app/page";
import { ChoiceGroup, FieldRow, FormField } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { formatDay } from "@/features/shared/format";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { requestPlan } from "./actions";
import { currencies, MAX_BUDGET } from "./hints";
import { SparkleIcon } from "@/components/icons";

type Props = {
  campaignId: string;
  occasions: OccurrenceOut[];
  /** `occasion_id|occurrence` to preselect, for example from the calendar. */
  occasion?: string;
  idempotencyKey: string;
  retry: boolean;
};

/** Optional guidance for the planner, then one request for a draft (FR-025–028). */
export function RequestPlanForm({ campaignId, occasions, occasion, idempotencyKey, retry }: Props) {
  const [state, formAction, pending] = useActionState(requestPlan, { status: "idle" });
  const value = (name: string, fallback = "") => state.values?.[name] ?? fallback;

  return (
    <form action={formAction} className="grid gap-4">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="idempotency_key" value={state.nextKey ?? idempotencyKey} />
      <div aria-live="polite" className="empty:hidden">
        {state.status === "error" && (
          <FormMessage tone="error" role="alert">
            {state.message}
          </FormMessage>
        )}
      </div>
      <p className="text-sm text-muted-foreground">Everything here is optional. AdAura fills the gaps from your brand profile.</p>
      <FormField label="Occasion" htmlFor="occasion">
        <NativeSelect id="occasion" name="occasion" key={value("occasion", occasion ?? "")} defaultValue={value("occasion", occasion ?? "")}>
          <NativeSelectOption value="">No occasion</NativeSelectOption>
          {occasions.map((o) => (
            <NativeSelectOption key={`${o.occasion_id}|${o.occurrence}`} value={`${o.occasion_id}|${o.occurrence}`}>
              {o.name} · {formatDay(o.date)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Start date" htmlFor="starts_on">
        <Input id="starts_on" name="starts_on" type="date" defaultValue={value("starts_on")} />
      </FormField>
      <FieldRow>
        <FormField label="Budget" htmlFor="budget">
          <Input id="budget" name="budget" type="number" min={1} max={MAX_BUDGET} step={1} inputMode="numeric" defaultValue={value("budget")} />
        </FormField>
        <FormField label="Currency" htmlFor="currency">
          <NativeSelect id="currency" name="currency" key={value("currency", "PKR")} defaultValue={value("currency", "PKR")}>
            {currencies.map((code) => (
              <NativeSelectOption key={code}>{code}</NativeSelectOption>
            ))}
          </NativeSelect>
        </FormField>
      </FieldRow>
      <ChoiceGroup
        legend="Budget type"
        name="budget_kind"
        defaultValue={value("budget_kind", "lifetime")}
        options={[
          { value: "lifetime", label: "Lifetime budget" },
          { value: "daily", label: "Daily budget" },
        ]}
      />
      <FormField label="Notes for the planner" htmlFor="notes">
        <Textarea id="notes" name="notes" rows={2} maxLength={1000} defaultValue={value("notes")} />
      </FormField>
      <Button type="submit" size="lg" loading={pending} loadingText="Requesting…">
        <SparkleIcon aria-hidden="true" />
        {retry ? "Draft the plan again" : "Draft the plan"}
      </Button>
    </form>
  );
}
