"use client";

import { startTransition, useActionState, useState, type FormEvent, type ReactNode } from "react";
import { PageTitle, FormMessage, StatusBadge } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { BudgetIcon, BusinessIcon, SwatchIcon, TeamIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { saveBrand, type BrandActionState } from "./actions";
import { Field, requiredFields, type BrandValues } from "./brand-form";
import { BrandPreview, treatmentImages, type PreviewDraft } from "./brand-preview";
import { ChoiceField } from "./choice-field";
import { brandSteps, labelOf, type BrandStep } from "./fields";

type TabKey = "details" | "creative" | "planning";
const tabs: { key: TabKey; label: string }[] = [
  { key: "details", label: "Brand details" },
  { key: "creative", label: "Ad style" },
  { key: "planning", label: "Planning" },
];

const sections: Record<BrandStep["id"], { tab: TabKey; title: string; detail: string; icon: typeof BusinessIcon }> = {
  1: { tab: "details", title: "Brand identity", detail: "Who you are and what you sell.", icon: BusinessIcon },
  2: { tab: "details", title: "Audience", detail: "Who your ads should reach.", icon: TeamIcon },
  3: { tab: "creative", title: "Creative preferences", detail: "How your ads should sound and look.", icon: SwatchIcon },
  4: { tab: "planning", title: "Budget", detail: "A planning figure. It never spends anything.", icon: BudgetIcon },
};

/** Short, fixed choices show as cards; everything else keeps the shared field. */
const cardFields = new Set(["copy_language", "brand_voice", "visual_treatment"]);

/** Older links (one tab per section) still open the right place. */
function tabFor(value: string | undefined): TabKey {
  if (value === "creative") return "creative";
  return value === "planning" || value === "budget" || value === "competitors" ? "planning" : "details";
}

const previewKeys = ["brand_name", "fashion_category", "copy_language", "brand_voice", "visual_treatment", "accent_color"] as const;

type Props = {
  values: BrandValues;
  revision: number;
  version: number;
  setupState: "not_started" | "deferred" | "complete";
  canEdit: boolean;
  missing: string[];
  /** Competitor references: their own form, streamed in separately. */
  references: ReactNode;
  initialTab?: string;
};

const stateBadge = { not_started: ["draft", "Not started"], deferred: ["pending", "In progress"], complete: ["ready", "Complete"] } as const;

/**
 * The Brand profile: three tabs beside a sample ad. Every profile field stays mounted (inactive
 * panels are only hidden), so one Save posts the whole profile.
 */
export function BrandEditor({ values, revision, version, setupState, canEdit, missing, references, initialTab }: Props) {
  const [state, formAction, pending] = useActionState<BrandActionState, FormData>(saveBrand, { status: "idle" });
  const [tab, setTab] = useState<TabKey>(tabFor(initialTab));
  const [draft, setDraft] = useState(() => Object.fromEntries(previewKeys.map((key) => [key, values[key] ?? ""])) as PreviewDraft);

  const select = (value: string) => {
    setTab(value as TabKey);
    const url = new URL(window.location.href);
    if (value === "details") url.searchParams.delete("tab");
    else url.searchParams.set("tab", value);
    window.history.replaceState(window.history.state, "", url);
  };

  // A failed save opens the first tab that holds an error (adjusted during render, once per result).
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    const errors = Object.keys(state.fieldErrors ?? {});
    const step = brandSteps.find((s) => s.fields.some((f) => errors.includes(f.name)));
    if (step) setTab(sections[step.id].tab);
  }

  // Sent by hand: a form action would reset the fields afterwards and lose what was typed on a refused save.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => formAction(data));
  };

  const readDraft = (form: HTMLFormElement) => {
    const data = new FormData(form);
    setDraft((current) => Object.fromEntries(previewKeys.map((key) => [key, String(data.get(key) ?? current[key])])) as PreviewDraft);
  };

  const [badge, badgeLabel] = stateBadge[setupState];

  return (
    <div className="@container">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="grid gap-2">
          <PageTitle>
            Brand <em className="display-accent">profile.</em>
          </PageTitle>
          <p className="text-sm text-muted-foreground">Set the defaults for new campaigns. Existing campaigns stay the same.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={badge}>{badgeLabel}</StatusBadge>
          {version > 0 && <span className="text-xs text-muted-foreground">Version {version} saved</span>}
          {canEdit && (
            <Button type="submit" form="brand-form" name="intent" value="save" size="lg" className="rounded-full" disabled={pending}>
              {pending ? "Saving…" : "Save changes"}
            </Button>
          )}
        </div>
      </header>

      <div className="mb-5 grid gap-3 empty:hidden" aria-live="polite">
        {state.status === "error" && (
          <FormMessage tone="error" role="alert">
            {state.message}{" "}
            {state.code === "stale_revision" && (
              <button type="button" onClick={() => window.location.reload()} className="cursor-pointer font-semibold underline">
                Reload
              </button>
            )}
          </FormMessage>
        )}
        {state.status === "saved" && (
          <FormMessage tone="success" role="status">
            Brand profile saved. New campaigns will use these details.
          </FormMessage>
        )}
        {!canEdit && (
          <FormMessage tone="info" role="note">
            View only. An Owner or Editor can change the brand profile.
          </FormMessage>
        )}
        {missing.length > 0 && (
          <FormMessage tone="info" role="note">
            Still needed: {missing.map(labelOf).join(", ")}.
          </FormMessage>
        )}
      </div>

      <div className="grid items-start gap-[22px] @4xl:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <Tabs value={tab} onValueChange={select} className="min-w-0 gap-4">
          <TabsList aria-label="Profile sections" className="h-12 w-full rounded-full bg-bright-snow p-1">
            {tabs.map(({ key, label }) => (
              <TabsTrigger key={key} value={key} className="flex-1 rounded-full data-active:bg-foreground! data-active:text-white! data-active:shadow-none!">
                {label}
                {brandSteps.some((s) => sections[s.id].tab === key && s.fields.some((f) => missing.includes(f.name))) && (
                  <span className="size-2 rounded-full bg-warning" aria-label="incomplete" role="img" />
                )}
              </TabsTrigger>
            ))}
          </TabsList>

          <form id="brand-form" action={formAction} onSubmit={submit} onChange={(event) => readDraft(event.currentTarget)} className="contents">
            <input type="hidden" name="mode" value="editor" />
            <input type="hidden" name="expected_revision" value={revision} />
            <fieldset className="grid min-w-0 disabled:opacity-70" disabled={!canEdit || pending}>
              {tabs.map(({ key }) => (
                <TabsContent key={key} value={key} forceMount className="grid gap-4 data-[state=inactive]:hidden">
                  {brandSteps
                    .filter((step) => sections[step.id].tab === key)
                    .map((step) => {
                      const section = sections[step.id];
                      return (
                        <section key={step.id} aria-labelledby={`section-title-${step.id}`} className="grid gap-5 rounded-[20px] border border-border bg-card p-4 shadow-card md:p-6">
                          <div className="flex items-center gap-3">
                            <IconTile icon={section.icon} tone="brief" />
                            <div>
                              <h2 id={`section-title-${step.id}`} className="text-lg font-semibold tracking-tight">
                                {section.title}
                              </h2>
                              <p className="text-sm text-muted-foreground">{section.detail}</p>
                            </div>
                          </div>
                          <div className="grid gap-x-5 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
                            {step.fields.map((field) =>
                              cardFields.has(field.name) ? (
                                <ChoiceField
                                  key={field.name}
                                  id={`brand-${field.name}`}
                                  name={field.name}
                                  label={field.label}
                                  options={field.options ?? []}
                                  defaultValue={values[field.name] ?? ""}
                                  required={requiredFields.has(field.name)}
                                  requireInBrowser={false}
                                  error={state.fieldErrors?.[field.name]}
                                  cards
                                  otherLabel={field.otherLabel}
                                  otherPlaceholder={field.otherPlaceholder}
                                  images={field.name === "visual_treatment" ? treatmentImages(draft.fashion_category) : undefined}
                                />
                              ) : (
                                <Field
                                  key={field.name}
                                  field={field}
                                  value={values[field.name] ?? ""}
                                  error={state.fieldErrors?.[field.name]}
                                  required={requiredFields.has(field.name)}
                                  requireInBrowser={false}
                                />
                              ),
                            )}
                          </div>
                        </section>
                      );
                    })}
                </TabsContent>
              ))}
            </fieldset>
          </form>

          {/* Outside the profile form: references save on their own. */}
          <div hidden={tab !== "planning"}>{references}</div>
        </Tabs>
        <BrandPreview draft={draft} onEditStyle={() => select("creative")} />
      </div>
    </div>
  );
}
