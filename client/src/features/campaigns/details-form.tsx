"use client";

import { Save } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { Facts, FormMessage } from "@/components/app/page";
import { ChoiceGroup, FormField } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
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
      <Facts
        items={[
          { label: "Objective", value: objectiveLabels[campaign.objective] ?? campaign.objective },
          { label: "Product or collection", value: campaign.product_name },
          ...(campaign.product_description ? [{ label: "Product description", value: campaign.product_description }] : []),
          { label: "Presentation", value: presentationLabels[campaign.presentation_mode] ?? campaign.presentation_mode },
        ]}
      />
    );
  }

  return (
    <form action={formAction} className="grid gap-5">
      <input type="hidden" name="campaign_id" value={campaign.id} />
      <input type="hidden" name="expected_revision" value={campaign.revision} />
      {FIELDS.map((name) => (
        <input key={name} type="hidden" name={`original_${name}`} value={original(name)} />
      ))}
      <div aria-live="polite" className="empty:hidden">
        {state.status === "error" && (
          <FormMessage tone="error" role="alert">
            {state.message} {state.code === "stale_revision" && <Link href={`/campaigns/${campaign.id}`}>Reload</Link>}
          </FormMessage>
        )}
        {state.status === "saved" && (
          <FormMessage tone="success" role="status">
            Campaign details saved.
          </FormMessage>
        )}
      </div>
      <FormField label="Campaign name" htmlFor="name">
        <Input id="name" name="name" type="text" required maxLength={120} defaultValue={value("name")} disabled={locked("name")} />
      </FormField>
      <FormField label="Campaign objective" htmlFor="objective">
        <NativeSelect id="objective" name="objective" key={value("objective")} defaultValue={value("objective")} disabled={locked("objective")}>
          {Object.entries(objectiveLabels).map(([key, label]) => (
            <NativeSelectOption key={key} value={key}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Product or collection" htmlFor="product_name">
        <Input id="product_name" name="product_name" type="text" required maxLength={120} defaultValue={value("product_name")} disabled={locked("product_name")} />
      </FormField>
      <FormField label="Product description" htmlFor="product_description" optional>
        <Textarea id="product_description" name="product_description" rows={3} maxLength={2000} defaultValue={value("product_description")} disabled={locked("product_description")} />
      </FormField>
      <ChoiceGroup
        legend="How should the product appear?"
        name="presentation_mode"
        defaultValue={value("presentation_mode")}
        disabled={locked("presentation_mode")}
        options={Object.entries(presentationLabels).map(([key, label]) => ({ value: key, label }))}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <p className="max-w-md text-xs text-muted-foreground">
          Changing the objective, product or presentation after a plan exists asks for a new plan.
        </p>
        <Button type="submit" variant="outline" loading={pending} loadingText="Saving…">
          <Save />
          Save details
        </Button>
      </div>
    </form>
  );
}
