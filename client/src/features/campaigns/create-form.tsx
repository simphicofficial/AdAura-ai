"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { FormMessage, PageTitle } from "@/components/app/page";
import { ArrowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { Category } from "@/features/overview/categories";
import type { OccurrenceOut, PrefillOut } from "@/features/shared/api-types";
import { createCampaign, type CreateState } from "./actions";
import type { Brief, BriefField } from "./brief";
import { CampaignSections, PlanningSection } from "./brief-sections";
import { BriefSummary } from "./brief-summary";

type Props = {
  prefill: PrefillOut;
  idempotencyKey: string;
  planIdempotencyKey: string;
  /** Null when they could not be read. */
  occasions: OccurrenceOut[] | null;
  /** `occasion_id|occurrence` chosen on the calendar. */
  occasion?: string;
  category: Category;
};

const billingCodes = new Set(["no_capacity", "insufficient_credits"]);

export function NewCampaignHeading() {
  return (
    <div className="grid gap-1.5">
      <Link href="/campaigns" className="text-[13px] text-muted-foreground hover:text-rusty-spice">
        ← Campaigns
      </Link>
      <PageTitle>
        New <em className="display-accent">campaign.</em>
      </PageTitle>
    </div>
  );
}

/** The browser may not reach AdAura at all, for example offline. Then nothing typed is lost. */
async function sendBrief(previous: CreateState, form: FormData): Promise<CreateState> {
  try {
    return await createCampaign(previous, form);
  } catch (error) {
    unstable_rethrow(error);
    return {
      status: "error",
      code: "unreachable",
      message: "AdAura could not be reached. Check your connection and try again.",
      campaignId: previous.campaignId,
      nextKey: String(form.get("idempotency_key")),
      nextPlanKey: String(form.get("plan_idempotency_key")),
    };
  }
}

/** The new campaign brief: fast-launch values to confirm, a live summary, then save or draft the plan (FR-032). */
export function NewCampaignForm({ prefill, idempotencyKey, planIdempotencyKey, occasions, occasion = "", category }: Props) {
  const [state, formAction, pending] = useActionState<CreateState, FormData>(sendBrief, {
    status: "idle",
    // Held here: saving refreshes the page, and new keys from it would break a safe repeat.
    nextKey: idempotencyKey,
    nextPlanKey: planIdempotencyKey,
  });
  const [sent, setSent] = useState("");
  const [brief, setBrief] = useState<Brief>(() => ({
    name: prefill.name ?? "",
    objective: prefill.objective ?? "",
    product_name: prefill.product_name ?? "",
    product_description: prefill.product_description ?? "",
    presentation_mode: prefill.presentation_mode ?? "on_model",
    occasion,
    starts_on: "",
    budget_kind: "lifetime",
    budget: "",
    currency: "PKR",
    notes: "",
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
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    setSent(String(data.get("intent") ?? "save"));
    startTransition(() => formAction(data));
  }

  const saveButton = (variant: "outline" | "ghost") => (
    <Button type="submit" name="intent" value="save" variant={variant} disabled={pending} loading={pending && sent === "save"} loadingText="Saving…">
      Save draft
    </Button>
  );

  return (
    <form action={formAction} onSubmit={submit} className="@container grid gap-6">
      <input type="hidden" name="idempotency_key" value={state.nextKey} />
      <input type="hidden" name="plan_idempotency_key" value={state.nextPlanKey} />
      {saved && <input type="hidden" name="campaign_id" value={saved} />}

      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <NewCampaignHeading />
        {!saved && saveButton("outline")}
      </header>

      <div ref={message} aria-live="polite" className="empty:hidden">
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
            {billingCodes.has(state.code ?? "") && (
              <p>
                <Link href="/billing">See plans and credits</Link>
              </p>
            )}
          </FormMessage>
        )}
      </div>

      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="grid min-w-0 content-start gap-5">
          <CampaignSections brief={brief} set={set} errors={state.fieldErrors} disabled={Boolean(saved)} sources={prefill.sources} category={category} />
          <PlanningSection brief={brief} set={set} occasions={occasions} note="Optional, and used only to draft the plan. Save draft does not keep these." />
        </div>
        <BriefSummary brief={brief} occasions={occasions} category={category} />
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
        <div>
          <p className="text-sm font-semibold">Next up: Campaign plan</p>
          <p className="text-sm text-muted-foreground">Review the suggested strategy before creating your ads.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {!saved && saveButton("ghost")}
          <Button type="submit" name="intent" value="plan" disabled={pending} loading={pending && sent === "plan"} loadingText="Requesting…">
            {saved ? "Try the plan again" : "Draft plan"} · 1 credit
            <ArrowIcon />
          </Button>
        </div>
      </footer>
    </form>
  );
}
