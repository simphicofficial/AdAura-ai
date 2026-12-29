"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { FormMessage } from "@/components/app/page";
import { toast } from "@/components/app/toast";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { Category } from "@/features/overview/categories";
import type { CampaignDetail, OccurrenceOut, PlanOut } from "@/features/shared/api-types";
import { sending } from "@/features/shared/sending";
import { saveBrief, type BriefState } from "./actions";
import { BillingHint } from "./billing-hint";
import { campaignFields, planningFrom, planProblem, planningFields, storedBrief, wishFields, type Brief, type BriefField, type Planning, type PlanningField } from "./brief";
import { CampaignSections, FromBrand, PlanningSection, type BrandFacts } from "./brief-sections";
import { BriefSummary } from "./brief-summary";
import { useCampaignLocal } from "./campaign-local";
import { PENDING } from "./create-form";
import { useHeaderStatus } from "./header-status";

type Props = {
  campaign: CampaignDetail;
  /** The newest plan, if there is one. */
  plan: PlanOut | null;
  /** Audience, dates and budget as saved with the campaign, of that plan, or the starting values. */
  planning: Planning;
  currency: string;
  /** Null when they could not be read. */
  occasions: OccurrenceOut[] | null;
  category: Category;
  brand: BrandFacts;
  photo: string | null;
  idempotencyKey: string;
  /** The last draft failed. */
  failed: boolean;
};

const FORM = "campaign-brief";
const LIVE = new Set(["active", "paused"]);

const sendBrief = sending(saveBrief);

/** Why some fields are closed, in the member's words. */
function lockedNote({ status, stage }: CampaignDetail): string | null {
  if (LIVE.has(status)) return "Only the name can change now that this campaign has been published.";
  if (stage === "planning") return "Your plan is being drafted from this brief. Only the name can change until it is ready.";
  if (stage === "generating") return "Your ads are being created from this brief. Only the name can change until they are ready.";
  return null;
}

/**
 * An existing campaign's brief: the same sections as a new one, filled in (FR-095). Saving sends the
 * revision that was loaded, so a teammate's change is never overwritten. Drafting a plan saves changed
 * details first, then asks for the plan of this same campaign (FR-025).
 *
 * What is typed in the audience and budget fields waits in this browser until it is saved, with the plan it
 * was meant to replace: a newer plan's own values win over it. The occasion and the notes always stay here.
 */
export function BriefForm({ campaign, plan, planning, currency, occasions, category, brand, photo, idempotencyKey, failed }: Props) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<BriefState, FormData>(sendBrief, { status: "idle" });
  const [sent, setSent] = useState("");
  /** The campaign as last loaded or saved here: what a save is compared with. */
  const [base, setBase] = useState(() => storedBrief(campaign));
  const [typed, setTyped] = useState(() => storedBrief(campaign).values);
  const [key, setKey] = useState(idempotencyKey);
  const [seen, setSeen] = useState(state);
  const [adopting, setAdopting] = useState(false);
  const [dismissed, setDismissed] = useState<BriefState | null>(null);

  const { local, change } = useCampaignLocal(campaign.id);
  const waiting = useCampaignLocal(PENDING);
  const version = String(plan?.version ?? 0);
  // Guidance typed for this plan, or for a first one. Older guidance was already used.
  const kept = local.brief && (local.briefPlan ?? "0") === version ? local.brief : null;

  // The fields of a brief that was just created wait under no id until its campaign is open.
  const pendingBrief = waiting.local.brief;
  const adopt = Boolean(pendingBrief && !plan && !local.brief);
  useEffect(() => {
    if (!pendingBrief) return;
    if (adopt) change({ brief: pendingBrief, briefPlan: "0" });
    waiting.change(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a new brief is waiting
  }, [adopt, pendingBrief]);

  const material = campaignFields.filter((name) => name !== "name");
  const closed: readonly string[] = campaign.stage === "planning" || campaign.stage === "generating" ? material : [];
  const locked: string[] = campaignFields.filter((name) => closed.includes(name) || !campaign.editable_fields.includes(name));
  if (closed.length || LIVE.has(campaign.status)) locked.push(...planningFields);
  // A field that closed while it was being changed shows what is stored; what was typed returns if it opens again.
  const brief: Brief = {
    ...typed,
    ...Object.fromEntries(campaignFields.filter((name) => locked.includes(name)).map((name) => [name, base.values[name]])),
    ...planning,
    ...kept,
  };
  const isDirty = (field: (typeof campaignFields)[number]) => brief[field].trim() !== base.values[field].trim();
  const dirty = campaignFields.some(isDirty);
  const unsaved = dirty || wishFields.some((name) => brief[name].trim() !== planning[name].trim());
  const drafted = plan && planningFrom(plan.brief);
  const replanned = planningFields.some((name) => brief[name] !== (drafted ?? planning)[name]);

  if (seen !== state) {
    setSeen(state);
    if (state.saved) setBase(state.saved);
    if (state.nextKey) setKey(state.nextKey);
  } else if (campaign.revision > base.revision && (!dirty || adopting)) {
    // Newer details arrived. They replace what is shown only when nothing typed would be lost, or when asked.
    const latest = storedBrief(campaign);
    setBase(latest);
    setTyped(latest.values);
    setAdopting(false);
    setDismissed(state);
  }

  function set(field: BriefField, value: string) {
    if ((planningFields as readonly string[]).includes(field)) {
      change({ brief: { ...kept, [field as PlanningField]: value }, briefPlan: version });
    } else setTyped((now) => ({ ...now, [field]: value }));
  }

  const problem = state.status === "error" && state !== dismissed ? state : null;
  const note = lockedNote(campaign);
  // A plan that still stands is opened, not drafted again, until something in the brief is different.
  const current = plan !== null && campaign.stage !== "brief" && !dirty && !replanned;
  const canPlan = !closed.length && !LIVE.has(campaign.status);
  useHeaderStatus(unsaved ? "Unsaved changes" : state.status === "saved" ? "Saved just now" : null);

  // The buttons sit below a long form, so bring a refusal to the member.
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem) message.current?.scrollIntoView({ block: "center" });
    else if (state.status === "saved") toast("Draft saved.", "success");
  }, [problem, state]);

  // Once saved, the campaign has the audience, dates and budget, and a teammate may change them.
  const settled = state.saved ?? (state.status === "saved" ? state : null);
  useEffect(() => {
    if (settled && kept) change({ brief: { occasion: brief.occasion, notes: brief.notes }, briefPlan: version });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each save
  }, [settled]);

  // Sent by hand so that React does not reset the fields after the action.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(form, submitter);
    const intent = String(data.get("intent") ?? "save");
    const wrong = intent === "plan" ? planProblem(brief, currency) : null;
    if (wrong) {
      toast(wrong.message, "warning");
      form.querySelector<HTMLElement>(`[name="${wrong.field}"]`)?.focus();
      return;
    }
    setSent(intent);
    startTransition(() => formAction(data));
  }

  function loadLatest() {
    setAdopting(true);
    router.refresh();
  }

  const shared = { brief, set, errors: problem?.fieldErrors, locked };
  const busy = (intent: string) => pending && sent === intent;

  return (
    <div className="builder">
      <div ref={message} aria-live="polite" className="mb-5 grid gap-3 empty:hidden">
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

      <div className="work">
        <form id={FORM} action={formAction} onSubmit={submit} className="editor">
          <input type="hidden" name="campaign_id" value={campaign.id} />
          <input type="hidden" name="idempotency_key" value={key} />
          <input type="hidden" name="expected_revision" value={base.revision} />
          {plan && campaign.stage !== "brief" && (
            <>
              <input type="hidden" name="plan_stage" value={campaign.stage} />
              <input type="hidden" name="plan_version" value={plan.version} />
              <input type="hidden" name="plan_fingerprint" value={plan.fingerprint} />
            </>
          )}
          {campaignFields.map((name) => (
            <input key={name} type="hidden" name={`original_${name}`} value={base.values[name]} />
          ))}
          {wishFields.map((name) => (
            <input key={name} type="hidden" name={`original_${name}`} value={planning[name]} />
          ))}
          <CampaignSections {...shared} category={category} />
          <PlanningSection {...shared} occasions={occasions} currency={currency} notes>
            <FromBrand brand={brand} />
          </PlanningSection>
        </form>
        <BriefSummary
          brief={brief}
          category={category}
          currency={currency}
          photo={photo}
          note={current ? "Viewing the current plan is free. Drafting a revision uses 1 credit." : "Your plan uses 1 credit. No ads will be published."}
        />
      </div>

      <footer className="campaign-footer">
        <div className="footer-copy">
          <strong>Next up: Campaign plan</strong>
          <p>Changes require a new plan approval. Your previous versions are kept.</p>
        </div>
        <div className="footer-buttons">
          {/* First, so that Enter saves and never spends a credit. */}
          <button type="submit" form={FORM} name="intent" value="save" className="secondary" disabled={pending} aria-busy={busy("save") || undefined}>
            {busy("save") ? "Saving…" : "Save draft"}
          </button>
          {current ? (
            <Link href={`/campaigns/${campaign.id}/plan`} className="primary">
              View current plan →
            </Link>
          ) : (
            canPlan && (
              <button type="submit" form={FORM} name="intent" value="plan" className="primary" disabled={pending} aria-busy={busy("plan") || undefined}>
                {busy("plan") ? (
                  <>
                    <Spinner /> Requesting…
                  </>
                ) : (
                  `${failed ? "Draft plan again" : "Draft plan"} · 1 credit →`
                )}
              </button>
            )
          )}
        </div>
      </footer>
    </div>
  );
}
