"use client";

import Link from "next/link";
import { type FormEvent, type ReactNode, useState } from "react";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { ArrowIcon, CheckIcon, EditIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ItemOut, ReviewOut } from "@/features/shared/api-types";
import { FollowWork } from "@/features/shared/follow-jobs";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import { decideAd, readChoice } from "./ad-actions";
import { choiceMark, itemName } from "./ad-words";
import { FeedPreview } from "./feed-preview";
import type { Ads, ItemQuotes } from "./load-ads";
import { ReviewNotes } from "./review-notes";
import { StepRail } from "./step-rail";
import { useCommand } from "./use-command";

/** The rules a review may name (review.py META_POLICY_V1). */
const rules: Record<string, string> = {
  misleading_claims: "Check this claim",
  guaranteed_results: "It may promise a result",
  personal_attributes: "It may speak about the viewer personally",
  before_after: "It may look like a before-and-after picture",
  adult_content: "It may look revealing",
  sensational_content: "It may look sensational",
  discrimination: "It may exclude people",
  third_party_brand: "It may show another brand",
  profanity: "Check the wording",
};
const brandParts: Record<string, string> = { language: "language", tone: "tone", visual_style: "look" };

const waits: Record<string, string> = {
  plan_not_approved: "The plan needs its approval first.",
  generation_in_progress: "New ads are being made.",
  visual_in_progress: "A new version of the picture is being made.",
  copy_in_progress: "A new version of the text is being made.",
  visual_review_missing: "The picture has no review yet.",
  copy_review_missing: "The text has no review yet.",
  visual_review_pending: "AdAura is reviewing the picture.",
  copy_review_pending: "AdAura is reviewing the text.",
  visual_review_failed: "The review of the picture did not finish. Ask for it again in Ads.",
  copy_review_failed: "The review of the text did not finish. Ask for it again in Ads.",
};
/** These end by themselves, so the page waits for them. */
const passing = /in_progress|pending|missing/;

type Finding = { good: boolean; title: string; text: string };
type Channel = { suitability?: { suitable?: boolean; note?: string }; compatibility?: { status?: string } };

/** The two reviews as one short list: what to look at first, then what is in order. */
function findingsOf(reviews: { part: string; review: ReviewOut }[]): Finding[] {
  const found: Finding[] = reviews.flatMap(({ review }) => review.policy_flags.map((flag) => ({ good: false, title: rules[String(flag.rule)] ?? "Check this before you approve", text: String(flag.concern ?? "") })));
  const off = reviews.flatMap(({ part, review }) => Object.entries(review.brand_findings ?? {}).filter(([, judged]) => judged === "mismatch").map(([what]) => `${brandParts[what] ?? what} of the ${part}`));
  found.push(off.length > 0 ? { good: false, title: "May not match your brand", text: `Look at the ${off.join(" and the ")}.` } : { good: true, title: "Matches your brand", text: "The language, tone and look follow your brand profile." });
  const misfits = reviews.flatMap(({ part, review }) => {
    const { suitability, compatibility } = (review.channel_findings ?? {}) as Channel;
    if (suitability?.suitable === false) return [suitability.note || `The ${part} may not work well in Facebook Feed.`];
    if (compatibility?.status === "blocked") return [`The ${part} breaks a Facebook Feed rule.`];
    return compatibility?.status === "warning" ? ["Added text covers much of the picture."] : [];
  });
  found.push(misfits.length > 0 ? { good: false, title: "May not fit Facebook Feed", text: misfits.join(" ") } : { good: true, title: "Fits Facebook Feed", text: "The picture has the right size and the text is short enough." });
  return found.sort((a, b) => Number(a.good) - Number(b.good));
}

/** Content review and its approval, G2 (FR-066 to FR-077): the exact picture and text a person approves. It publishes nothing. */
export function ReviewAd({
  campaignId,
  ads: { selection, reviews },
  picture,
  text,
  src,
  plan,
  fitting,
  quotes,
  canDecide,
}: {
  campaignId: string;
  ads: Ads;
  picture: ItemOut;
  text: ItemOut;
  src: string | undefined;
  plan: number | null;
  /** The version of the fitting in use, or null for a campaign without a model. */
  fitting: number | null;
  quotes: ItemQuotes;
  canDecide: boolean;
}) {
  const studio = `/campaigns/${campaignId}/studio`;
  const reviewOf = (item: ItemOut) => reviews.find((entry) => entry.item_id === item.id)?.review ?? null;
  const judged = [
    { part: "picture", review: reviewOf(picture) },
    { part: "text", review: reviewOf(text) },
  ].filter((each): each is { part: string; review: ReviewOut } => each.review?.status === "reviewed");
  const first = [picture, text].find((item) => reviewOf(item)?.id === selection.prioritized_review_id);
  const mark = choiceMark(selection);
  const rows = [
    ["Picture", picture],
    ["Text", text],
  ] as const;

  return (
    <>
      {selection.blockers.some((blocker) => passing.test(blocker)) && <FollowWork key={mark} check={() => readChoice(campaignId, mark)} />}
      <div className="grid items-start gap-[22px] min-[768px]:grid-cols-2 min-[1171px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(17rem,0.85fr)]">
        <FeedPreview src={src} square={picture.version?.aspect === "1:1"} copy={text.version?.copy_text ?? null} />
        <div className="grid min-w-0 gap-7">
          <section aria-labelledby="checks-title">
            <h2 id="checks-title" className="text-[17px] font-semibold">
              Before you approve
            </h2>
            {judged.length > 0 ? (
              <ul className="mt-4 grid gap-4 text-sm">
                {findingsOf(judged).map((finding, index) => (
                  <li key={index} className="flex gap-3">
                    {finding.good ? <CheckIcon className="mt-0.5 size-[18px] shrink-0 text-success" strokeWidth={2.2} /> : <WarningIcon className="mt-0.5 size-[18px] shrink-0 text-rusty-spice" />}
                    <div>
                      <p className="font-semibold">
                        {!finding.good && <span className="sr-only">To check: </span>}
                        {finding.title}
                      </p>
                      <p className="text-muted-foreground">{finding.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">AdAura&apos;s checks show here when the reviews are done.</p>
            )}
          </section>
          {first && (
            <section aria-label={`Review of ${itemName(first)}`} className="border-t pt-6">
              <h2 className="mb-3 text-[17px] font-semibold">AdAura on {itemName(first).toLowerCase()}</h2>
              <ReviewNotes key={first.version?.id} campaignId={campaignId} item={first} review={reviewOf(first)} quotes={quotes} canEdit={canDecide && !selection.approved} />
            </section>
          )}
          <section aria-labelledby="approving-title" className="border-t pt-6">
            <h2 id="approving-title" className="text-[17px] font-semibold">
              What you&apos;re approving
            </h2>
            <dl className="mt-3 grid gap-2.5 text-sm [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&_dd]:text-right [&_dd]:font-medium [&_dt]:text-muted-foreground">
              {rows.map(([label, item]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {item.slot}, version {item.version?.number}
                    {item.review?.score != null && <span className="block text-[13px] font-normal text-muted-foreground">{item.review.score} out of 10</span>}
                  </dd>
                </div>
              ))}
              {plan !== null && (
                <div>
                  <dt>Plan</dt>
                  <dd>Version {plan}, approved</dd>
                </div>
              )}
              {fitting !== null && (
                <div>
                  <dt>Fitting</dt>
                  <dd>Version {fitting}, approved</dd>
                </div>
              )}
            </dl>
            <p className="mt-4 text-[13px] text-muted-foreground">These checks are AdAura&apos;s advice. Meta makes its own decision after you publish.</p>
          </section>
        </div>
        <div className="min-w-0 min-[768px]:col-span-2 min-[1171px]:col-span-1">
          <Decision {...{ campaignId, selection, studio, canDecide }}>
            <Approvals selection={selection} planApproved={plan !== null} />
          </Decision>
        </div>
      </div>
    </>
  );
}

type Selection = Ads["selection"];

function Decision({ campaignId, selection, studio, canDecide, children }: { campaignId: string; selection: Selection; studio: string; canDecide: boolean; children: ReactNode }) {
  const { run, running, error } = useCommand();
  const { fingerprint, revision } = selection;
  // The tick belongs to exactly this content. When the content changes, it is gone.
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const checked = fingerprint !== null && checkedFor === fingerprint;
  const last = selection.decisions[0];
  const change = (
    <Button asChild variant="outline" className="w-full">
      <Link href={studio}>
        <EditIcon />
        Change the ad
      </Link>
    </Button>
  );

  const send = (decision: "approved" | "rejected", feedback: string | null) =>
    fingerprint && run(decision, { fingerprint, revision, feedback }, (key) => decideAd(key, campaignId, { decision, fingerprint, revision, feedback }), () => setAsking(false));

  if (selection.approved)
    return (
      <StepRail
        title="This ad is approved"
        text="Nothing is published yet, and nothing was spent. Publishing has its own approval."
        action={
          <div className="grid gap-2">
            <Button asChild className="w-full">
              <Link href={`/campaigns/${campaignId}/publish`}>
                Set up publishing
                <ArrowIcon />
              </Link>
            </Button>
            {canDecide && change}
          </div>
        }
        error={error}
        note={canDecide && "Changing the picture or text withdraws this approval."}
      >
        {children}
      </StepRail>
    );

  const withdrawn = last?.decision === "approved" && !last.standing;
  const returned = last?.decision === "rejected" && last.fingerprint === fingerprint;
  return (
    <StepRail
      title={returned ? "Changes were asked for" : "Approve this ad?"}
      text={
        returned ? (
          <>{last.feedback ? `“${last.feedback}”` : "Change the picture or text, or approve it as it is."}</>
        ) : canDecide ? (
          "Approving doesn't publish it or spend anything."
        ) : (
          "An Owner or Editor decides."
        )
      }
      error={error}
      action={
        <div className="grid gap-3">
          {withdrawn && <FormMessage tone="warning">The ad changed after it was approved, so it needs a new approval.</FormMessage>}
          {selection.blockers.length > 0 && (
            <ul className="grid gap-1.5 text-sm" aria-label="Still to do">
              {selection.blockers.map((blocker) => (
                <li key={blocker} className="flex gap-2">
                  <WarningIcon className="mt-0.5 size-4 shrink-0 text-rusty-spice" />
                  {waits[blocker] ?? "Something is still missing."}
                </li>
              ))}
            </ul>
          )}
          {canDecide && !asking && (
            <>
              <label className={cn("flex items-start gap-3 text-sm", !selection.ready_for_approval && "opacity-60")}>
                <input type="checkbox" checked={checked} disabled={!selection.ready_for_approval} onChange={(event) => setCheckedFor(event.target.checked ? fingerprint : null)} className="mt-0.5 size-4 shrink-0 accent-crimson-carrot" />
                I&apos;ve checked the picture and the text.
              </label>
              <Button className="w-full" disabled={!checked || !selection.ready_for_approval || running !== null} loading={running === "approved"} loadingText="Approving…" onClick={() => send("approved", null)}>
                <CheckIcon strokeWidth={2.4} />
                Approve ad
              </Button>
              {returned ? (
                change
              ) : (
                <Button variant="outline" className="w-full" disabled={fingerprint === null || running !== null} onClick={() => setAsking(true)}>
                  <EditIcon />
                  Ask for changes
                </Button>
              )}
            </>
          )}
          {canDecide && asking && <AskForm running={running === "rejected"} cancel={() => setAsking(false)} send={(feedback) => send("rejected", feedback)} />}
        </div>
      }
    >
      {children}
    </StepRail>
  );
}

function AskForm({ running, cancel, send }: { running: boolean; cancel: () => void; send: (feedback: string) => void }) {
  return (
    <form
      className="grid gap-3"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        send(String(new FormData(event.currentTarget).get("feedback") ?? "").trim());
      }}
    >
      <FormField label="What should change?" htmlFor="feedback" hint="Your team reads this here. AdAura changes nothing by itself.">
        <Textarea id="feedback" name="feedback" rows={4} maxLength={1000} required />
      </FormField>
      <Button type="submit" loading={running} loadingText="Saving…">
        Ask for changes
      </Button>
      <Button type="button" variant="outline" onClick={cancel} disabled={running}>
        Cancel
      </Button>
    </form>
  );
}

function Approvals({ selection, planApproved }: { selection: Selection; planApproved: boolean }) {
  const last = selection.decisions[0];
  const ad = selection.approved ? "Approved" : last?.decision === "rejected" && last.fingerprint === selection.fingerprint ? "Changes asked" : "To decide";
  const rows: [string, ReactNode][] = [
    ["Plan", <Badge key="plan" variant={planApproved ? "success" : "muted"}>{planApproved ? "Approved" : "Not approved"}</Badge>],
    ["Ad", <Badge key="ad" variant={selection.approved ? "success" : "info"}>{ad}</Badge>],
    ["Publishing", <Badge key="publishing" variant="muted">Later</Badge>],
  ];
  return (
    <section aria-labelledby="approvals-title" className="campaign-panel">
      <h2 id="approvals-title" className="!text-[15px]">
        Approvals
      </h2>
      <dl className="mt-3 grid gap-3 text-sm">
        {rows.map(([label, badge]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{badge}</dd>
          </div>
        ))}
      </dl>
      {selection.decisions.length > 0 && (
        <details className="mt-4 text-[13px]">
          <summary className="cursor-pointer font-medium text-rusty-spice">Earlier decisions on the ad</summary>
          <ol className="mt-2 grid gap-2 text-muted-foreground">
            {selection.decisions.map((each) => (
              <li key={each.id}>
                {each.decision === "approved" ? (each.standing ? "Approved" : "Approved, later withdrawn") : "Changes asked"}, {formatDay(each.decided_at)}
                {each.feedback && <span className="block">“{each.feedback}”</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
