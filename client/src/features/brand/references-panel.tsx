"use client";

import { Globe, RotateCw, Save } from "lucide-react";
import { useActionState } from "react";
import { FormMessage, StatusBadge } from "@/components/app/page";
import { FormField } from "@/components/app/form";
import { SectionCard } from "@/components/app/surface";
import { SubmitButton } from "@/components/app/submit-button";
import { WebsiteIcon } from "@/components/icons";
import { Input } from "@/components/ui/input";
import type { components } from "@/server/api-schema";
import { JobWatcher } from "@/features/shared/job-watcher";
import { formatDay } from "@/features/shared/format";
import { retryReference, saveReferences } from "./references-actions";

type References = components["schemas"]["ReferencesResponse"];
type Reference = components["schemas"]["ReferenceOut"];

const statusText: Record<Reference["status"], string> = {
  pending: "Reading",
  ready: "Ready",
  failed: "Could not read",
};

/** Competitor references for planning context (FR-021–023). Shown on Brand profile and onboarding. */
export function ReferencesPanel({ data }: { data: References }) {
  const [state, formAction, pending] = useActionState(saveReferences, { status: "idle" });
  const saved = [...data.references].sort((a, b) => a.position - b.position);
  const reading = saved.find((site) => site.status === "pending" && site.job_id);
  const inputs = Array.from({ length: data.max_references }, (_, i) => saved[i]?.url ?? "");

  return (
    <SectionCard
      icon={WebsiteIcon}
      tone="brief"
      title="Competitor references"
      titleId="references-title"
      description="Optional. Show AdAura who you compete with, so plans match your market."
      action={<span className="rounded-full bg-muted px-3 py-1 text-xs font-bold text-muted-foreground">{saved.length} of {data.max_references}</span>}
      contentClassName="grid gap-5"
    >
      <ol className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]" aria-label="How references are used">
        {[
          ["Add websites", "Up to three public shop or brand pages you see as competition."],
          ["AdAura reads them", "In the background: prices, offers, tone and how products are shown."],
          ["Plans get context", "Budgets and messages are pitched against your market. Nothing is copied."],
        ].map(([title, body], i) => (
          <li key={title} className="flex gap-3 rounded-2xl border border-border bg-muted/60 p-3.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-stage-brief text-xs font-extrabold text-stage-brief-ink">{i + 1}</span>
            <span className="grid gap-0.5 text-sm">
              <span className="font-bold">{title}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{body}</span>
            </span>
          </li>
        ))}
      </ol>

      {saved.length === 0 ? (
        <p className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-input px-4 py-3.5 text-sm text-muted-foreground">
          <Globe className="size-4 shrink-0" aria-hidden="true" />
          No competitor references yet.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {saved.map((site) => (
            <ReferenceRow key={site.id} site={site} canEdit={data.can_edit} />
          ))}
        </ul>
      )}
      {reading?.job_id && <JobWatcher jobId={reading.job_id} label="Reading competitor websites" />}

      {data.can_edit ? (
        <form action={formAction} className="grid gap-4">
          <div aria-live="polite" className="empty:hidden">
            {state.status === "error" && (
              <FormMessage tone="error" role="alert">
                {state.message}
              </FormMessage>
            )}
            {state.status === "saved" && (
              <FormMessage tone="success" role="status">
                References saved. They are read in the background.
              </FormMessage>
            )}
          </div>
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))]">
            {inputs.map((saved, i) => {
              const error = state.fieldErrors?.[`url_${i}`];
              const url = state.values?.[`url_${i}`] ?? saved;
              return (
                <FormField key={`${i}-${url}`} label={`Competitor website ${i + 1}`} htmlFor={`reference-${i}`} error={error} errorId={`reference-${i}-error`}>
                  <div className="relative">
                    <Globe className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input
                      id={`reference-${i}`}
                      name={`url_${i}`}
                      type="url"
                      inputMode="url"
                      autoComplete="url"
                      placeholder="https://competitor.pk"
                      defaultValue={url}
                      className="pl-10"
                      aria-invalid={error ? "true" : undefined}
                      aria-describedby={error ? `reference-${i}-error` : undefined}
                    />
                  </div>
                </FormField>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">Only public pages are read. Leave a box empty to remove that reference.</p>
            <SubmitButton formNoValidate pendingText="Saving…" disabled={pending}>
              <Save />
              Save references
            </SubmitButton>
          </div>
        </form>
      ) : (
        <FormMessage tone="info" role="note">
          You have view-only access. An Owner or Editor can change competitor references.
        </FormMessage>
      )}
    </SectionCard>
  );
}

function ReferenceRow({ site, canEdit }: { site: Reference; canEdit: boolean }) {
  const [state, retryAction, pending] = useActionState(retryReference, { status: "idle" });
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 bg-card px-4 py-3.5">
      <div className="flex min-w-0 gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-stage-brief text-sm font-extrabold text-stage-brief-ink uppercase" aria-hidden="true">
          {hostOf(site.url).slice(0, 1)}
        </span>
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-bold break-all">{hostOf(site.url)}</p>
          <p className="text-xs break-all text-muted-foreground">{site.url}</p>
          {site.retrieved_at && <p className="text-xs text-muted-foreground">Read {formatDay(site.retrieved_at)}</p>}
          {site.status === "failed" && (
            <>
              {site.failure_message && <p className="text-xs text-muted-foreground">{site.failure_message}</p>}
              <p className="text-xs text-muted-foreground">Campaigns can still be planned without it.</p>
            </>
          )}
          {state.status === "error" && (
            <p className="text-sm font-medium text-danger" role="alert">
              {state.message}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <StatusBadge status={site.status}>{statusText[site.status]}</StatusBadge>
        {canEdit && site.status === "failed" && (
          <form action={retryAction}>
            <input type="hidden" name="reference_id" value={site.id} />
            <SubmitButton variant="outline" size="sm" pendingText="Retrying…" disabled={pending}>
              <RotateCw />
              Try again
            </SubmitButton>
          </form>
        )}
      </div>
    </li>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
