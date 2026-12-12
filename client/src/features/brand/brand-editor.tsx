"use client";

import Link from "next/link";
import { useActionState, useState, type ReactNode } from "react";
import { Save } from "lucide-react";
import { FormMessage } from "@/components/app/page";
import { SubmitButton } from "@/components/app/submit-button";
import { IconTile } from "@/components/app/sunny";
import { BudgetIcon, BusinessIcon, WebsiteIcon, SwatchIcon, TeamIcon } from "@/components/icons";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { saveBrand, type BrandActionState } from "./actions";
import { Field, requiredFields, type BrandValues } from "./brand-form";
import type { BrandStep } from "./fields";

const sectionMeta = {
  1: { key: "essentials", label: "Essentials", icon: BusinessIcon, tone: "brief" },
  2: { key: "audience", label: "Audience", icon: TeamIcon, tone: "approval" },
  3: { key: "creative", label: "Creative", icon: SwatchIcon, tone: "creative" },
  4: { key: "budget", label: "Budget", icon: BudgetIcon, tone: "live" },
} as const;

const tabKeys = ["essentials", "audience", "creative", "budget", "competitors"] as const;
type TabKey = (typeof tabKeys)[number];

type Props = {
  steps: BrandStep[];
  values: BrandValues;
  revision: number;
  canEdit: boolean;
  missing: string[];
  /** Competitor references: their own form, streamed in separately. */
  references: ReactNode;
  initialTab?: string;
};

/**
 * The Brand profile editor: one tab per section beside the snapshot. Every profile field stays
 * mounted (inactive panels are only hidden), so one Save posts the whole profile.
 */
export function BrandEditor({ steps, values, revision, canEdit, missing, references, initialTab }: Props) {
  const [state, formAction, pending] = useActionState<BrandActionState, FormData>(saveBrand, { status: "idle" });
  const [tab, setTab] = useState<TabKey>(tabKeys.includes(initialTab as TabKey) ? (initialTab as TabKey) : "essentials");

  const select = (value: string) => {
    setTab(value as TabKey);
    const url = new URL(window.location.href);
    if (value === "essentials") url.searchParams.delete("tab");
    else url.searchParams.set("tab", value);
    window.history.replaceState(window.history.state, "", url);
  };

  // A failed save opens the first tab that holds an error (adjusted during render, once per result).
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    const errors = Object.keys(state.fieldErrors ?? {});
    const step = steps.find((s) => s.fields.some((f) => errors.includes(f.name)));
    if (step) setTab(sectionMeta[step.id].key);
  }

  return (
    <Tabs value={tab} onValueChange={select} className="min-w-0 gap-5">
      <TabsList aria-label="Brand profile sections" className="h-12 w-full justify-start shadow-card sm:w-fit">
        {steps.map((step) => {
          const meta = sectionMeta[step.id];
          const incomplete = step.fields.some((f) => missing.includes(f.name));
          return (
            <TabsTrigger key={meta.key} value={meta.key} className="flex-none px-3.5 sm:px-4">
              <meta.icon className="size-4" aria-hidden="true" />
              {meta.label}
              {incomplete && (
                <span className="size-2 rounded-full bg-warning" aria-label="incomplete" role="img" />
              )}
            </TabsTrigger>
          );
        })}
        <TabsTrigger value="competitors" className="flex-none px-3.5 sm:px-4">
          <WebsiteIcon className="size-4" aria-hidden="true" />
          Competitors
        </TabsTrigger>
      </TabsList>

      <form action={formAction} className={cn("grid gap-5", tab === "competitors" && "hidden")}>
        <input type="hidden" name="mode" value="editor" />
        <input type="hidden" name="expected_revision" value={revision} />

        <div aria-live="polite" className="empty:hidden">
          {state.status === "error" && (
            <FormMessage tone="error" role="alert">
              {state.message} {state.code === "stale_revision" && <Link href="/brand">Reload</Link>}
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
            View only. An Owner or Editor can change the brand profile.
          </FormMessage>
        )}

        <fieldset className="grid min-w-0 disabled:opacity-70" disabled={!canEdit || pending}>
          {steps.map((step) => {
            const meta = sectionMeta[step.id];
            return (
              <TabsContent
                key={meta.key}
                value={meta.key}
                forceMount
                className="data-[state=inactive]:hidden"
              >
                <section
                  aria-labelledby={`section-title-${step.id}`}
                  className="grid gap-5 rounded-2xl border border-border bg-card p-5 shadow-card md:p-6"
                >
                  <div className="flex items-center gap-3 border-b border-border pb-4">
                    <IconTile icon={meta.icon} tone={meta.tone} />
                    <h2 id={`section-title-${step.id}`} className="text-[1.0625rem] font-extrabold tracking-tight">
                      {step.title}
                    </h2>
                  </div>
                  <div className="grid gap-x-5 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
                    {step.fields.map((field) => (
                      <Field
                        key={field.name}
                        field={field}
                        value={values[field.name] ?? ""}
                        error={state.fieldErrors?.[field.name]}
                        required={requiredFields.has(field.name)}
                        requireInBrowser={false}
                      />
                    ))}
                  </div>
                </section>
              </TabsContent>
            );
          })}
        </fieldset>

        {canEdit && (
          <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-panel px-5 py-3.5 text-panel-foreground shadow-pop">
            <p className="text-sm text-panel-muted">Saves every tab. Applies to new campaigns.</p>
            <SubmitButton name="intent" value="save" variant="inverse" pendingText="Saving…">
              <Save />
              Save profile
            </SubmitButton>
          </div>
        )}
      </form>

      <TabsContent value="competitors">{references}</TabsContent>
    </Tabs>
  );
}
