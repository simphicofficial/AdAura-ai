"use client";

import { CalendarCheck, RotateCcw, Save, Trash2 } from "lucide-react";
import { useActionState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { FieldRow, FormField } from "@/components/app/form";
import { buttonVariants, Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { BusinessSettingsOut, OccurrenceOut } from "@/features/shared/api-types";
import { cn } from "@/lib/utils";
import { addOccasion, removeOccasion, saveBusinessSettings, setOverride } from "./actions";
import { regionNames } from "./month";
import { PlusIcon } from "@/components/icons";

function Message({ state, saved }: { state: { status: string; message?: string }; saved?: string }) {
  return (
    <div aria-live="polite" className="empty:hidden">
      {state.status === "error" && (
        <FormMessage tone="error" role="alert">
          {state.message}
        </FormMessage>
      )}
      {state.status === "saved" && saved && (
        <FormMessage tone="success" role="status">
          {saved}
        </FormMessage>
      )}
    </div>
  );
}

/** A business-only planning date for an estimated occasion (FR-034). Sits on the dark timing panel. */
export function OverrideForm({ occasion }: { occasion: OccurrenceOut }) {
  const [state, formAction, pending] = useActionState(setOverride, { status: "idle" });
  const error = state.fieldErrors?.date;
  return (
    <form action={formAction} className="grid gap-3 rounded-lg bg-white/[0.05] p-4 ring-1 ring-panel-border">
      <input type="hidden" name="occasion_id" value={occasion.occasion_id} />
      <input type="hidden" name="occurrence" value={occasion.occurrence} />
      <Message state={state} />
      <div className="grid gap-1.5">
        <label htmlFor="override-date" className="text-sm font-medium">
          Planning date
        </label>
        <Input
          id="override-date"
          name="date"
          type="date"
          required
          defaultValue={state.values?.date ?? occasion.date}
          aria-invalid={error ? true : undefined}
          aria-describedby="override-hint"
          className="text-foreground"
        />
        <p className="text-xs text-panel-muted" id="override-hint">
          Move it up to 3 days from the estimate to match your local announcement. Other businesses keep their own date.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="set" variant="inverse" size="sm" disabled={pending}>
          <CalendarCheck />
          Save date
        </Button>
        {occasion.source === "override" && (
          <Button
            type="submit"
            name="intent"
            value="clear"
            variant="ghost"
            size="sm"
            className="text-panel-foreground hover:bg-white/10 hover:text-panel-foreground"
            disabled={pending}
            formNoValidate
          >
            <RotateCcw />
            Use the estimate
          </Button>
        )}
      </div>
    </form>
  );
}

export function RemoveOccasionForm({ occasionId }: { occasionId: string }) {
  const [state, formAction, pending] = useActionState(removeOccasion, { status: "idle" });
  return (
    <form action={formAction} className="grid gap-2">
      <input type="hidden" name="occasion_id" value={occasionId} />
      <Message state={state} />
      <Button
        type="submit"
        variant="ghost"
        size="sm"
        className="justify-self-start text-panel-muted hover:bg-white/10 hover:text-panel-foreground"
        loading={pending}
        loadingText="Removing…"
      >
        <Trash2 />
        Remove occasion
      </Button>
    </form>
  );
}

/** A custom occasion owned by this business (FR-035). Opens as a popover card under its button. */
export function AddOccasionForm({ idempotencyKey }: { idempotencyKey: string }) {
  const [state, formAction, pending] = useActionState(addOccasion, { status: "idle" });
  const v = (name: string) => state.values?.[name] ?? "";
  const err = (name: string) => state.fieldErrors?.[name];
  return (
    <details className="group relative">
      <summary className={cn(buttonVariants({ size: "lg" }), "list-none [&::-webkit-details-marker]:hidden")}>
        <PlusIcon aria-hidden="true" />
        Add occasion
      </summary>
      <form
        action={formAction}
        aria-label="Add occasion"
        className="absolute top-[calc(100%+0.5rem)] right-0 z-30 grid w-[min(92vw,26rem)] gap-4 rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg"
      >
        <input type="hidden" name="idempotency_key" value={state.nextKey ?? idempotencyKey} />
        <Message state={state} saved="Occasion added." />
        <FormField label="Occasion name" htmlFor="occasion-name" error={err("name")}>
          <Input id="occasion-name" name="name" type="text" required maxLength={80} defaultValue={v("name")} />
        </FormField>
        <FieldRow>
          <FormField label="Date" htmlFor="occasion-start" error={err("starts_on")}>
            <Input id="occasion-start" name="starts_on" type="date" required defaultValue={v("starts_on")} />
          </FormField>
          <FormField label="Ends" htmlFor="occasion-end" optional>
            <Input id="occasion-end" name="ends_on" type="date" defaultValue={v("ends_on")} />
          </FormField>
        </FieldRow>
        <FormField label="Hashtags" htmlFor="occasion-tags" hint="Up to five, separated by spaces.">
          <Input id="occasion-tags" name="hashtags" type="text" defaultValue={v("hashtags")} />
        </FormField>
        <FieldRow>
          <FormField label="Region" htmlFor="occasion-region">
            <NativeSelect id="occasion-region" name="region" defaultValue={v("region")}>
              <NativeSelectOption value="">All regions</NativeSelectOption>
              {Object.entries(regionNames).map(([code, name]) => (
                <NativeSelectOption key={code} value={code}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="Reminder lead (days)" htmlFor="occasion-lead">
            <Input id="occasion-lead" name="lead_days" type="number" min={1} max={60} defaultValue={v("lead_days") || "14"} />
          </FormField>
        </FieldRow>
        <div className="flex justify-end border-t pt-4">
          <Button type="submit" loading={pending} loadingText="Saving…">
            <Save />
            Save occasion
          </Button>
        </div>
      </form>
    </details>
  );
}

/** Region and timezone decide which occasions appear and what "today" is (Owner only). */
export function SettingsForm({ settings }: { settings: BusinessSettingsOut }) {
  const [state, formAction, pending] = useActionState(saveBusinessSettings, { status: "idle" });
  const tzError = state.fieldErrors?.timezone;
  return (
    <Card role="region" aria-labelledby="settings-title">
      <CardHeader>
        <SectionTitle id="settings-title">Region and timezone</SectionTitle>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="grid gap-4">
          <input type="hidden" name="expected_revision" value={settings.revision} />
          <Message state={state} saved="Settings saved." />
          <FormField label="Business region" htmlFor="settings-region">
            <NativeSelect id="settings-region" name="region" defaultValue={state.values?.region ?? settings.region}>
              {Object.entries(regionNames).map(([code, name]) => (
                <NativeSelectOption key={code} value={code}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="Timezone" htmlFor="settings-timezone" error={tzError}>
            <Input id="settings-timezone" name="timezone" type="text" defaultValue={state.values?.timezone ?? settings.timezone} />
          </FormField>
          <div>
            <Button type="submit" variant="outline" size="sm" loading={pending} loadingText="Saving…">
              <Save />
              Save settings
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
