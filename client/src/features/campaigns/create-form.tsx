"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { FormMessage } from "@/components/app/page";
import { toast } from "@/components/app/toast";
import { Spinner } from "@/components/ui/spinner";
import type { Category } from "@/features/overview/categories";
import type { OccurrenceOut, PrefillOut } from "@/features/shared/api-types";
import { sending } from "@/features/shared/sending";
import { DEFAULT_CURRENCY } from "@/features/shared/format";
import { createCampaign, type CreateState } from "./actions";
import { BillingHint } from "./billing-hint";
import { campaignFields, planProblem, startPlanning, type Brief, type BriefField } from "./brief";
import { CampaignSections, PlanningSection } from "./brief-sections";
import { BriefSummary } from "./brief-summary";
import { useCampaignLocal } from "./campaign-local";

type Props = {
  prefill: PrefillOut;
  idempotencyKey: string;
  planIdempotencyKey: string;
  /** Null when they could not be read. */
  occasions: OccurrenceOut[] | null;
  /** The name of the occasion chosen on the calendar. */
  occasion?: string;
  category: Category;
  today: string;
  audience: string;
};

/** Where the audience and budget of a brief being saved wait until its campaign has an id. */
export const PENDING = "new";

export function NewCampaignHeading() {
  return (
    <div>
      <Link href="/campaigns" className="return">
        ← Campaigns
      </Link>
      <h1>
        New <em>campaign.</em>
      </h1>
    </div>
  );
}

const sendBrief = sending(createCampaign, (previous, form) => ({
  campaignId: previous.campaignId,
  nextPlanKey: String(form.get("plan_idempotency_key")),
}));

/** The new campaign brief: fast-launch values to confirm, a live summary, then save or draft the plan (FR-032). */
export function NewCampaignForm({ prefill, idempotencyKey, planIdempotencyKey, occasions, occasion = "", category, today, audience }: Props) {
  const [state, formAction, pending] = useActionState<CreateState, FormData>(sendBrief, {
    status: "idle",
    // Held here: saving refreshes the page, and new keys from it would break a safe repeat.
    nextKey: idempotencyKey,
    nextPlanKey: planIdempotencyKey,
  });
  const [sent, setSent] = useState("");
  const { change } = useCampaignLocal(PENDING);
  const [brief, setBrief] = useState<Brief>(() => ({
    name: prefill.name ?? "",
    objective: prefill.objective ?? "sales",
    product_name: prefill.product_name ?? "",
    product_description: prefill.product_description ?? "",
    presentation_mode: prefill.presentation_mode ?? "on_model",
    ...startPlanning(today, audience),
    occasion,
  }));
  const set = (field: BriefField, value: string) => setBrief((now) => ({ ...now, [field]: value }));
  const saved = state.campaignId;

  // The buttons sit below a long form, so bring a refusal to the member.
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status === "error") message.current?.scrollIntoView({ block: "center" });
  }, [state]);

  // Sent by hand so that React does not reset the fields after the action.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(form, submitter);
    const intent = String(data.get("intent") ?? "save");
    const problem = intent === "plan" ? planProblem(brief, DEFAULT_CURRENCY) : null;
    if (problem) {
      toast(problem.message, "warning");
      form.querySelector<HTMLElement>(`[name="${problem.field}"]`)?.focus();
      return;
    }
    // The campaign stores the rest.
    change({ brief: { occasion: brief.occasion, notes: brief.notes } });
    setSent(intent);
    startTransition(() => formAction(data));
  }

  const saving = pending && sent === "save";
  const saveButton = (className: string) => (
    <button type="submit" name="intent" value="save" className={className} disabled={pending} aria-busy={saving || undefined}>
      {saving ? "Saving…" : "Save draft"}
    </button>
  );

  return (
    <form action={formAction} onSubmit={submit} className="builder">
      <input type="hidden" name="idempotency_key" value={state.nextKey} />
      <input type="hidden" name="plan_idempotency_key" value={state.nextPlanKey} />
      {saved && <input type="hidden" name="campaign_id" value={saved} />}

      <header>
        <NewCampaignHeading />
        {!saved && saveButton("save-draft")}
      </header>

      <div ref={message} aria-live="polite" className="mb-5 empty:hidden">
        {state.status === "error" && (
          <FormMessage tone="error" role="alert">
            {saved ? (
              <>
                Your draft is saved. The plan could not be requested: {state.message}{" "}
                <Link href={`/campaigns/${saved}`} className="font-semibold underline">
                  Open your draft
                </Link>
              </>
            ) : (
              state.message
            )}
            <BillingHint code={state.code} />
          </FormMessage>
        )}
      </div>

      <div className="work">
        <div className="editor">
          <CampaignSections brief={brief} set={set} errors={state.fieldErrors} locked={saved ? campaignFields : []} category={category} />
          <PlanningSection brief={brief} set={set} occasions={occasions} currency={DEFAULT_CURRENCY} />
        </div>
        <BriefSummary brief={brief} category={category} currency={DEFAULT_CURRENCY} note="Your plan uses 1 credit. No ads will be published." />
      </div>

      <footer className="campaign-footer">
        <div className="footer-copy">
          <strong>Next up: Campaign plan</strong>
          <p>Review the suggested strategy before creating your ads.</p>
        </div>
        <div className="footer-buttons">
          {!saved && saveButton("secondary")}
          <button type="submit" name="intent" value="plan" className="primary" disabled={pending} aria-busy={(pending && sent === "plan") || undefined}>
            {pending && sent === "plan" ? (
              <>
                <Spinner /> Requesting…
              </>
            ) : (
              `${saved ? "Try the plan again" : "Draft plan"} · 1 credit →`
            )}
          </button>
        </div>
      </footer>
    </form>
  );
}
