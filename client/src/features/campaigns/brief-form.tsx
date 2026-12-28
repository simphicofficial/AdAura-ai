"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { FormMessage } from "@/components/app/page";
import { ArrowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { Category } from "@/features/overview/categories";
import type { CampaignDetail, OccurrenceOut, PlanOut } from "@/features/shared/api-types";
import { saveBrief, type BriefState } from "./actions";
import { campaignFields, planningFields, storedBrief, type Brief, type BriefField, type PlanningField } from "./brief";
import { BillingHint, CampaignSections, PlanningSection } from "./brief-sections";
import { BriefSummary } from "./brief-summary";

type Props = {
  campaign: CampaignDetail;
  /** The newest plan, if there is one. */
  plan: PlanOut | null;
  /** Dates and budget to start the planning fields from. */
  planning: Record<PlanningField, string>;
  /** Null when they could not be read. */
  occasions: OccurrenceOut[] | null;
  category: Category;
  idempotencyKey: string;
  /** The last draft failed. */
  failed: boolean;
  /** The proposed or approved plan, in place of the planning fields once there is one. */
  children?: ReactNode;
};

const FORM = "campaign-brief";
const LIVE = new Set(["active", "paused"]);

/**
 * The planning fields last sent for each campaign, and the plan they were meant to replace. The campaign does not
 * store them and following a draft opens the page anew, so without this a failed draft would lose them.
 * Written only in the browser, and gone on reload.
 */
const lastGuidance = new Map<string, { plan?: number; fields: Record<PlanningField, string> }>();

/** The browser may not reach AdAura at all, for example offline. Then nothing typed is lost. */
async function sendBrief(previous: BriefState, form: FormData): Promise<BriefState> {
  try {
    return await saveBrief(previous, form);
  } catch (error) {
    unstable_rethrow(error);
    return {
      status: "error",
      code: "unreachable",
      message: "AdAura could not be reached. Check your connection and try again.",
      nextKey: String(form.get("idempotency_key")),
    };
  }
}

/** Why some fields are closed, in the member's words. */
function lockedNote({ status, stage, editable_fields }: CampaignDetail): string | null {
  if (editable_fields.length === 0) return "This campaign is finished, so its brief can no longer change.";
  if (LIVE.has(status)) return "Only the name can change now that this campaign has been published.";
  if (stage === "planning") return "Your plan is being drafted from this brief. Only the name can change until it is ready.";
  if (stage === "generating") return "Your ads are being created from this brief. Only the name can change until they are ready.";
  return null;
}

/**
 * An existing campaign's brief: the same sections as a new one, filled in (FR-095). Saving sends the
 * revision that was loaded, so a teammate's change is never overwritten. Drafting a plan saves changed
 * details first, then asks for the plan of this same campaign (FR-025).
 */
export function BriefForm({ campaign, plan, planning, occasions, category, idempotencyKey, failed, children }: Props) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<BriefState, FormData>(sendBrief, { status: "idle" });
  const [sent, setSent] = useState("");
  /** The campaign as last loaded or saved here: what a save is compared with. */
  const [base, setBase] = useState(() => storedBrief(campaign));
  const [typed, setTyped] = useState<Brief>(() => {
    const sentBefore = lastGuidance.get(campaign.id);
    return { ...storedBrief(campaign).values, ...(sentBefore && sentBefore.plan === plan?.version ? sentBefore.fields : planning) };
  });
  const [key, setKey] = useState(idempotencyKey);
  const [seen, setSeen] = useState({ state, plan: plan?.version });
  const [adopting, setAdopting] = useState(false);
  const [dismissed, setDismissed] = useState<BriefState | null>(null);

  const material = campaignFields.filter((name) => name !== "name");
  const closed: readonly string[] = campaign.stage === "planning" || campaign.stage === "generating" ? material : [];
  const locked = campaignFields.filter((name) => closed.includes(name) || !campaign.editable_fields.includes(name));
  // A field that closed while it was being changed shows what is stored; what was typed returns if it opens again.
  const brief: Brief = { ...typed, ...Object.fromEntries(locked.map((name) => [name, base.values[name]])) };
  const isDirty = (field: (typeof campaignFields)[number]) => brief[field].trim() !== base.values[field].trim();
  const dirty = campaignFields.some(isDirty);

  if (seen.state !== state) {
    setSeen({ ...seen, state });
    if (state.saved) setBase(state.saved);
    if (state.nextKey) setKey(state.nextKey);
  } else if (seen.plan !== plan?.version) {
    setSeen({ ...seen, plan: plan?.version });
    setTyped({ ...typed, ...planning });
  } else if (campaign.revision > base.revision && (!dirty || adopting)) {
    // Newer details arrived. They replace what is shown only when nothing typed would be lost, or when asked.
    const latest = storedBrief(campaign);
    setBase(latest);
    setTyped({ ...typed, ...latest.values });
    setAdopting(false);
    setDismissed(state);
  }

  const set = (field: BriefField, value: string) => setTyped((now) => ({ ...now, [field]: value }));
  const planningStage = campaign.stage === "brief";
  const withdraws = plan !== null && !planningStage && material.some(isDirty);
  const problem = state.status === "error" && state !== dismissed ? state : null;
  const note = lockedNote(campaign);

  // The buttons sit below a long form, so bring a refusal to the member.
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem) message.current?.scrollIntoView({ block: "center" });
  }, [problem]);

  // Sent by hand so that React does not reset the fields after the action.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    const intent = String(data.get("intent") ?? "save");
    setSent(intent);
    if (intent === "plan") {
      const fields = Object.fromEntries(planningFields.map((name) => [name, brief[name]])) as Record<PlanningField, string>;
      lastGuidance.set(campaign.id, { plan: plan?.version, fields });
    }
    startTransition(() => formAction(data));
  }

  function loadLatest() {
    setAdopting(true);
    router.refresh();
  }

  return (
    <div className="@container grid gap-6">
      <div ref={message} aria-live="polite" className="grid gap-3 empty:hidden">
        {problem && (
          <FormMessage tone="error" role="alert">
            {problem.code === "stale_revision" ? (
              <>
                <p>Someone else changed this campaign while you had it open. Your changes are not saved.</p>
                <Button type="button" variant="outline" size="sm" onClick={loadLatest} loading={adopting} loadingText="Loading…">
                  Load the latest version
                </Button>
              </>
            ) : (
              <p>
                {problem.planRefused && `${problem.saved ? "Your changes are saved. " : ""}The plan could not be requested: `}
                {problem.message}
              </p>
            )}
            <BillingHint code={problem.code} />
          </FormMessage>
        )}
        {note && (
          <FormMessage tone="info" role="note">
            {note}
          </FormMessage>
        )}
      </div>

      <div className="grid gap-[22px] @4xl:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="grid min-w-0 content-start gap-5">
          <form id={FORM} action={formAction} onSubmit={submit} className="grid gap-5">
            <input type="hidden" name="campaign_id" value={campaign.id} />
            <input type="hidden" name="idempotency_key" value={key} />
            <input type="hidden" name="expected_revision" value={base.revision} />
            {campaignFields.map((name) => (
              <input key={name} type="hidden" name={`original_${name}`} value={base.values[name]} />
            ))}
            <CampaignSections brief={brief} set={set} errors={problem?.fieldErrors} locked={locked} category={category} />
            {planningStage && (
              <PlanningSection brief={brief} set={set} occasions={occasions} note="Optional, and used only to draft the plan. Save draft does not keep these." />
            )}
          </form>
          {children}
          <p className="rounded-[14px] bg-card px-4 md:bg-bright-snow py-3 text-sm text-muted-foreground">
            <strong className="font-semibold text-foreground">Your brand is already here.</strong> Version {campaign.brand_version} of your brand
            informs this campaign. Later brand edits do not change it.{" "}
            <Link href="/brand" className="font-medium text-rusty-spice hover:underline">
              See your brand
            </Link>
          </p>
        </div>
        <BriefSummary brief={brief} occasions={occasions} category={category} plan={planningStage ? undefined : plan?.brief} />
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
        <div>
          <p className="text-sm font-semibold">{planningStage ? "Next up: Campaign plan" : "Campaign brief"}</p>
          <p className="text-sm text-muted-foreground">
            {withdraws
              ? "Saving this change withdraws the current plan. You then draft a new one for 1 credit."
              : planningStage && !plan
                ? "Review the suggested strategy before creating your ads."
                : "A new product, objective or photo style needs a new plan. Your previous versions are kept."}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {campaign.editable_fields.length > 0 && (
            <>
              <span role="status" className="text-[13px] text-muted-foreground">
                {dirty ? "Unsaved changes" : "All changes saved"}
              </span>
              {/* First, so that Enter saves and never spends a credit. */}
              <Button
                type="submit"
                form={FORM}
                name="intent"
                value="save"
                variant={planningStage ? "ghost" : dirty ? "default" : "outline"}
                disabled={pending || !dirty}
                loading={pending && sent === "save"}
                loadingText="Saving…"
              >
                {planningStage ? "Save draft" : "Save changes"}
              </Button>
            </>
          )}
          {planningStage && (
            <Button type="submit" form={FORM} name="intent" value="plan" disabled={pending} loading={pending && sent === "plan"} loadingText="Requesting…">
              {failed ? "Draft plan again" : "Draft plan"} · 1 credit
              <ArrowIcon />
            </Button>
          )}
          {!planningStage && plan && !dirty && (
            <Button asChild>
              <Link href={`/campaigns/${campaign.id}/plan`}>
                {campaign.stage === "plan_review" || campaign.stage === "planning" ? "View current plan" : "View the approved plan"}
                <ArrowIcon />
              </Link>
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
}
