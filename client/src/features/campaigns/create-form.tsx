"use client";

import { FilePlus2 } from "lucide-react";
import { useActionState } from "react";
import { FormMessage } from "@/components/app/page";
import { ChoiceGroup, FormField } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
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
    return source ? sourceText[source] ?? source : undefined;
  };
  const error = (name: string) => state.fieldErrors?.[name];
  const invalid = (name: string) => (state.fieldErrors?.[name] ? { "aria-invalid": true, "aria-describedby": `${name}-error` } : {});

  return (
    <form action={formAction} className="grid gap-5">
      <input type="hidden" name="idempotency_key" value={state.nextKey ?? idempotencyKey} />
      {occasion && <input type="hidden" name="occasion" value={occasion} />}
      <div aria-live="polite" className="empty:hidden">
        {state.status === "error" && (
          <FormMessage tone="error" role="alert">
            {state.message}
          </FormMessage>
        )}
      </div>
      {occasionName && <FormMessage tone="info">Planning for {occasionName}. You choose the dates on the next step.</FormMessage>}

      <FormField label="Campaign name" htmlFor="name" error={error("name")} errorId="name-error">
        <Input id="name" name="name" type="text" required maxLength={120} defaultValue={value("name")} {...invalid("name")} />
      </FormField>
      <FormField label="Campaign objective" htmlFor="objective" hint={hint("objective")} error={error("objective")} errorId="objective-error">
        <NativeSelect id="objective" name="objective" required key={value("objective")} defaultValue={value("objective")} {...invalid("objective")}>
          <NativeSelectOption value="">Select…</NativeSelectOption>
          {Object.entries(objectiveLabels).map(([key, label]) => (
            <NativeSelectOption key={key} value={key}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Product or collection" htmlFor="product_name" hint={hint("product_name")} error={error("product_name")} errorId="product_name-error">
        <Input id="product_name" name="product_name" type="text" required maxLength={120} defaultValue={value("product_name")} {...invalid("product_name")} />
      </FormField>
      <FormField label="Product description" htmlFor="product_description" optional hint={hint("product_description")}>
        <Textarea id="product_description" name="product_description" rows={3} maxLength={2000} defaultValue={value("product_description")} />
      </FormField>
      <ChoiceGroup
        legend="How should the product appear?"
        name="presentation_mode"
        required
        defaultValue={value("presentation_mode")}
        hint={hint("presentation_mode")}
        error={error("presentation_mode")}
        options={Object.entries(presentationLabels).map(([key, label]) => ({
          value: key,
          label,
          description: key === "on_model" ? "Your garment worn by a model" : "Your product on its own",
        }))}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="text-xs font-medium tracking-wide uppercase">Placement</span>
          <Badge variant="outline">{PLACEMENT}</Badge>
        </p>
        <Button type="submit" size="lg" loading={pending} loadingText="Creating…">
          <FilePlus2 />
          Create draft
        </Button>
      </div>
    </form>
  );
}
