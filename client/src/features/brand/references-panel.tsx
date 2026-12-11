"use client";

import { IconTile } from "@/components/app/sunny";
import { WebsiteIcon } from "@/components/icons";
import { useActionState } from "react";
import { FormMessage, SectionTitle, StatusBadge } from "@/components/app/page";
import { FormField } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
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
    <Card role="region" aria-labelledby="references-title">
      <CardHeader className="flex items-start gap-3">
        <IconTile icon={WebsiteIcon} tone="brief" />
        <div className="space-y-1">
          <SectionTitle id="references-title">Competitor references</SectionTitle>
          <p className="text-sm text-muted-foreground">Up to three public websites. AdAura reads them in the background for planning context.</p>
        </div>
      </CardHeader>
      <CardContent className="grid gap-5">
        {saved.length === 0 ? (
          <p className="rounded-2xl border-2 border-dashed px-4 py-3 text-sm text-muted-foreground">No competitor references yet.</p>
        ) : (
          <ul className="divide-y rounded-2xl bg-muted/60">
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
            {inputs.map((saved, i) => {
              const error = state.fieldErrors?.[`url_${i}`];
              const url = state.values?.[`url_${i}`] ?? saved;
              return (
                <FormField key={`${i}-${url}`} label={`Competitor website ${i + 1}`} htmlFor={`reference-${i}`} error={error} errorId={`reference-${i}-error`}>
                  <Input
                    id={`reference-${i}`}
                    name={`url_${i}`}
                    type="url"
                    inputMode="url"
                    placeholder="https://"
                    defaultValue={url}
                    aria-invalid={error ? "true" : undefined}
                    aria-describedby={error ? `reference-${i}-error` : undefined}
                  />
                </FormField>
              );
            })}
            <div className="flex justify-end">
              <Button type="submit" disabled={pending} formNoValidate>
                {pending ? "Saving…" : "Save references"}
              </Button>
            </div>
          </form>
        ) : (
          <FormMessage tone="info" role="note">
            You have view-only access. An Owner or Editor can change competitor references.
          </FormMessage>
        )}
      </CardContent>
    </Card>
  );
}

function ReferenceRow({ site, canEdit }: { site: Reference; canEdit: boolean }) {
  const [state, retryAction, pending] = useActionState(retryReference, { status: "idle" });
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 gap-3">
        <WebsiteIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium break-all">{site.url}</p>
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
            <Button type="submit" variant="outline" size="sm" disabled={pending}>
              Try again
            </Button>
          </form>
        )}
      </div>
    </li>
  );
}
