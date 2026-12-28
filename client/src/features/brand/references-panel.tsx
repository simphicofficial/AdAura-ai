"use client";

import { Link2, RotateCw } from "lucide-react";
import { useActionState, useRef, useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { SubmitButton } from "@/components/app/submit-button";
import type { components } from "@/server/api-schema";
import { JobWatcher } from "@/features/shared/job-watcher";
import { formatDay } from "@/features/shared/format";
import { retryReference, saveReferences } from "./references-actions";
import { BrandHeading } from "./brand-editor";
import { remember, useLocalValue } from "./brand-local";

type References = components["schemas"]["ReferencesResponse"];
type Reference = components["schemas"]["ReferenceOut"];

const statusText: Record<Reference["status"], string> = {
  pending: "Reading",
  ready: "Ready",
  failed: "Could not read",
};


function parseNames(raw: string | null): string[] {
  try {
    const entries = JSON.parse(raw ?? "[]");
    return Array.isArray(entries) ? entries.filter(n => typeof n === "string") : [];
  } catch { return []; }
}

export function ReferencesPanel({ data, scope }: { data: References; scope: string }) {
  const key = "adaura-brand-competitors-v1:" + scope;
  const names = parseNames(useLocalValue(key));
  const sites = [...data.references].sort((a, b) => a.position - b.position);
  const count = names.length + sites.length;
  const reading = sites.find(site => site.status === "pending" && site.job_id);
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  async function save(urls: string[]) {
    const form = new FormData();
    urls.forEach((url, index) => form.set("url_" + index, url));
    setPending(true);
    try {
      const result = await saveReferences({ status: "idle" }, form);
      if (result.status === "saved") return true;
      setError(Object.values(result.fieldErrors ?? {})[0] || result.message || "Could not save references.");
    } catch {
      setError("Could not save references. Try again.");
    } finally {
      setPending(false);
    }
    return false;
  }

  function saveNames(next: string[]) {
    if (!remember(key, JSON.stringify(next))) {
      setError("This browser could not save the competitor.");
      return false;
    }
    setFeedback(next.length > names.length ? "Competitor name saved in this browser." : "");
    return true;
  }

  return (
    <section className="brand-card" aria-label="Competitor references">
      <BrandHeading icon={Link2} title="Competitors" detail={count ? count + " of 3 references" : "Brands you compare yourself with."} />
      <ul id="references">
        {sites.map(site => <li className="brand-ref" key={site.id}>
          <ReferenceRow site={site} canEdit={data.can_edit} />
          {data.can_edit && <button type="button" disabled={pending} className="b light" onClick={() => {
            setError("");
            void save(sites.filter(s => s.id !== site.id).map(s => s.url));
          }}>Remove</button>}
        </li>)}
        {names.map(name => <li className="brand-ref" key={name}>
          <span>{name}</span>
          {data.can_edit && <button type="button" className="b light" onClick={() => saveNames(names.filter(n => n !== name))}>Remove</button>}
        </li>)}
      </ul>
      {reading?.job_id && <JobWatcher jobId={reading.job_id} label="Reading competitor websites" />}
      {data.can_edit && <>
        <button className="b light" type="button" disabled={pending} onClick={() => {
          setError("");
          setFeedback("");
          if (count >= data.max_references) return setFeedback("Remove a reference to add another.");
          dialog.current?.querySelector("form")?.reset();
          dialog.current?.showModal();
        }}>Add competitor</button>
        <dialog ref={dialog} aria-labelledby="add-title" className="brand-dialog" onCancel={event => { if (pending) event.preventDefault(); }}>
          <form className="grid gap-5" onSubmit={async event => {
            event.preventDefault();
            if (pending || count >= data.max_references) return;
            setError("");
            const value = String(new FormData(event.currentTarget).get("competitor") ?? "").trim();
            if (!value) return setError("Enter a brand or website.");
            if (names.includes(value) || sites.some(s => s.url === value)) return setError("This competitor is already listed.");
            const website = /^https?:/i.test(value) || /^[^\s/]+\.[^\s/]+/.test(value);
            const ok = website
              ? await save([...sites.map(site => site.url), /^https?:/i.test(value) ? value : "https://" + value])
              : saveNames([...names, value]);
            if (ok) dialog.current?.close();
          }}>
            <h2 id="add-title" className="text-xl font-semibold">Add competitor</h2>
            <label className="brand-field">Brand or website
              <input name="competitor" required disabled={pending} aria-invalid={!!error} onChange={() => setError("")} />
            </label>
            {error && <p role="alert" className="text-danger">{error}</p>}
            <div className="flex justify-end gap-2">
              <button className="b light" type="button" disabled={pending} onClick={() => { setError(""); dialog.current?.close(); }}>Cancel</button>
              <button className="b" disabled={pending}>{pending ? "Adding…" : "Add"}</button>
            </div>
          </form>
        </dialog>
      </>}
      {error && !pending && <p role="alert" className="brand-ref-error text-danger">{error}</p>}
      {feedback && <p className="mt-3 text-sm text-muted-foreground" role="status">{feedback}</p>}
    </section>
  );
}

function ReferenceRow({ site, canEdit }: { site: Reference; canEdit: boolean }) {
  const [state, retryAction, pending] = useActionState(retryReference, { status: "idle" });
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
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
    </div>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
