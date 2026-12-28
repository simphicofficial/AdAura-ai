"use client";

import { useOrganization } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import { FormMessage } from "@/components/app/page";
import { toast } from "@/components/app/toast";
import { ArrowIcon, CheckIcon, EditIcon, WarningIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useCampaignLocal } from "@/features/campaigns/campaign-local";
import type { ItemOut, ReviewOut } from "@/features/shared/api-types";
import { FollowWork } from "@/features/shared/follow-jobs";
import { formatDay } from "@/features/shared/format";
import { decideAd, readChoice } from "./ad-actions";
import { choiceMark, ctaLabels, itemName } from "./ad-words";
import { Artboard } from "./artboard";
import { destination } from "./drafts";
import type { Ads, ItemQuotes } from "./load-ads";
import { ReviewNotes } from "./review-notes";
import { StepFailure } from "./step-rail";
import { backdrops } from "./studio-canvas";
import { useCommand } from "./use-command";
import { usePictureSize } from "./use-picture-size";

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
  visual_review_failed: "The review of the picture did not finish. Ask for it again in the ad studio.",
  copy_review_failed: "The review of the text did not finish. Ask for it again in the ad studio.",
};
/** These end by themselves, so the page waits for them. */
const passing = /in_progress|pending|missing/;

type Channel = { suitability?: { suitable?: boolean; note?: string }; compatibility?: { status?: string } };

/** What the two reviews found wrong, in short sentences. Empty when nothing was. */
function concernsOf(reviews: { part: string; review: ReviewOut }[]): string[] {
  const flags = reviews.flatMap(({ review }) => review.policy_flags.map((flag) => `${rules[String(flag.rule)] ?? "Check this before you approve"}. ${String(flag.concern ?? "")}`.trim()));
  const off = reviews.flatMap(({ part, review }) => Object.entries(review.brand_findings ?? {}).filter(([, judged]) => judged === "mismatch").map(([what]) => `${brandParts[what] ?? what} of the ${part}`));
  const misfits = reviews.flatMap(({ part, review }) => {
    const { suitability, compatibility } = (review.channel_findings ?? {}) as Channel;
    if (suitability?.suitable === false) return [suitability.note || `The ${part} may not work well in Facebook Feed.`];
    if (compatibility?.status === "blocked") return [`The ${part} breaks a Facebook Feed rule.`];
    return compatibility?.status === "warning" ? ["Added text covers much of the picture."] : [];
  });
  return [...flags, ...(off.length ? [`May not match your brand: look at the ${off.join(" and the ")}.`] : []), ...misfits];
}

type Props = {
  campaign: { id: string; name: string; product: string };
  brand: string;
  /** The campaign's main product photo. */
  photo: string | undefined;
  ads: Ads;
  picture: ItemOut;
  text: ItemOut;
  src: string | undefined;
  facts: { objective: string; audience: string; schedule: string; total: string };
  plan: number | null;
  /** The version of the fitting in use, or null for a campaign without a model. */
  fitting: number | null;
  quotes: ItemQuotes;
  canDecide: boolean;
};

/** Content review and its approval, G2 (FR-066 to FR-077), as in the prototype: the exact picture and text a person approves. It publishes nothing. */
export function ReviewAd({ campaign, brand, photo, ads: { selection, reviews }, picture, text, src, facts, plan, fitting, quotes, canDecide }: Props) {
  const { local } = useCampaignLocal(campaign.id);
  const { organization } = useOrganization();
  const name = organization?.name ?? (brand || "Your business");
  const copy = text.version!.copy_text!;
  const { overlay = "None", overlayText = "" } = local.image ?? {};
  const placement = local.content?.platform === "Instagram" ? "Instagram" : "Facebook";
  const url = destination(local.content?.url ?? "");
  const studio = `/campaigns/${campaign.id}/products`;
  const size = usePictureSize(src);

  const reviewOf = (item: ItemOut) => reviews.find((entry) => entry.item_id === item.id)?.review ?? null;
  const judged = [
    { part: "picture", review: reviewOf(picture) },
    { part: "text", review: reviewOf(text) },
  ].filter((each): each is { part: string; review: ReviewOut } => each.review?.status === "reviewed");
  const concerns = concernsOf(judged);
  const first = [picture, text].find((item) => reviewOf(item)?.id === selection.prioritized_review_id);
  const mark = choiceMark(selection);
  const versions = [`${itemName(picture)}, version ${picture.version!.number}`, `${itemName(text)}, version ${text.version!.number}`, plan !== null && `Plan version ${plan}`, fitting !== null && `Fitting version ${fitting}`].filter(Boolean);

  return (
    <>
      {selection.blockers.some((blocker) => passing.test(blocker)) && <FollowWork key={mark} check={() => readChoice(campaign.id, mark)} />}
      <div className="rv">
        <section aria-label="Campaign being reviewed" className="rv-card rv-context">
          <div className="rv-product">
            {(photo ?? src) && (
              // Signed links change on every visit and cannot go through the image optimizer.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo ?? src} alt="" />
            )}
            <div>
              <small>Campaign</small>
              <h2>{campaign.name}</h2>
              <p>{campaign.product}</p>
            </div>
          </div>
          {canDecide && (
            <div className="rv-tools">
              <Link href={studio} className="rv-edit">
                Edit image
              </Link>
              <Link href={`${studio}?edit=content`} className="rv-edit">
                Edit content
              </Link>
            </div>
          )}
        </section>

        <Stage
          {...{ name, placement, url, copy }}
          addLink={canDecide ? `${studio}?edit=content` : null}
          art={src ? <Artboard scene={{ finished: src, backdrop: backdrops[0], overlay: { spot: overlay, text: overlayText } }} label={`${itemName(picture)} for ${campaign.product}`} /> : <p className="p-6">The picture cannot be shown now. Reload to try again.</p>}
        />

        <section aria-labelledby="summary-title" className="rv-card rv-summary">
          <h2 id="summary-title">Campaign summary</h2>
          {[
            ["Objective", facts.objective],
            ["Audience", facts.audience],
            ["Schedule", facts.schedule],
            ["Total budget", facts.total],
          ].map(([label, value]) => (
            <div key={label} className="rv-row">
              <p>{label}</p>
              <strong>{value}</strong>
            </div>
          ))}
        </section>

        <section aria-labelledby="checks-title" className="rv-card rv-checks">
          <h2 id="checks-title">Before approval</h2>
          <Check
            name="Image resolution"
            ok={typeof size === "object" && Math.min(size.width, size.height) >= 600}
            info={size === "loading" ? "Reading the picture…" : size === "unavailable" ? "Image unavailable" : `${size.width} × ${size.height} px · Check the crop.`}
          />
          <Check name="Headline" ok={copy.headline.length > 0 && copy.headline.length <= 40} info={`${copy.headline.length} of 40 characters`} />
          <Check name="Destination" ok={Boolean(url)} info={url ? new URL(url).hostname : "Add a link in Edit content."} />
          <Check
            name="Brand review"
            ok={judged.length === 2 && concerns.length === 0}
            info={concerns.length ? concerns.join(" ") : judged.length === 2 ? "The language, tone and look follow your brand profile." : `Confirm the voice and product claims match ${name}.`}
          >
            {first && (
              <details className="rv-more mt-2">
                <summary>AdAura on {itemName(first).toLowerCase()}</summary>
                <ReviewNotes key={first.version?.id} campaignId={campaign.id} item={first} review={reviewOf(first)} quotes={quotes} canEdit={canDecide && !selection.approved} />
              </details>
            )}
        <details className="rv-more mt-2">
          <summary>What you&apos;re approving</summary>
          <p>{versions.join(" · ")}</p>
          {overlay !== "None" && overlayText.trim() && <p>The text on the picture is kept in this browser and is not part of the approval yet.</p>}
          {selection.decisions.length > 0 && (
            <ol aria-label="Earlier decisions on the ad" className="grid gap-1.5">
              {selection.decisions.map((each) => (
                <li key={each.id}>
                  {each.decision === "approved" ? (each.standing ? "Approved" : "Approved, later withdrawn") : "Changes asked"}, {formatDay(each.decided_at)}
                  {each.feedback && <span className="block text-muted-foreground">“{each.feedback}”</span>}
                </li>
              ))}
            </ol>
          )}
        </details>
          </Check>
        </section>

        <Decision {...{ campaign, selection, placement, canDecide }} />
      </div>
    </>
  );
}

function Check({ name, info, ok, children }: { name: string; info: string; ok: boolean; children?: ReactNode }) {
  return (
    <div className={ok ? "rv-check" : "rv-check rv-notice"}>
      <b aria-hidden="true">{ok ? "✓" : "!"}</b>
      <div>
        <strong>
          {!ok && <span className="sr-only">To check: </span>}
          {name}
        </strong>
        <p>{info}</p>
        {children}
      </div>
    </div>
  );
}

/** The ad as a post, on the platform chosen above it. */
function Stage({ name, placement, url, copy, addLink, art }: { name: string; placement: string; url: string; copy: { headline: string; primary_text: string; description: string; hashtags: string[]; cta: string }; addLink: string | null; art: ReactNode }) {
  const [platform, setPlatform] = useState(placement);
  const [seen, setSeen] = useState(placement);
  if (seen !== placement) {
    // The choice kept in this browser arrives after the first render.
    setSeen(placement);
    setPlatform(placement);
  }
  const instagram = platform === "Instagram";
  const caption = <Caption key={platform} text={copy.primary_text} description={instagram ? copy.description : ""} tags={copy.hashtags.join(" ")} />;
  const picture = <div className="demo-art">{art}</div>;
  const button = ctaLabels[copy.cta] ?? copy.cta;
  const foot = (
    <div className="rv-foot">
      <div dir="auto">
        <strong>{copy.headline}</strong>
        <p>{instagram ? "" : copy.description}</p>
      </div>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="rv-cta">
          {button}
        </a>
      ) : addLink ? (
        <Link href={addLink} className="rv-cta">
          Add link
        </Link>
      ) : (
        <span className="rv-cta">{button}</span>
      )}
    </div>
  );
  return (
    <section aria-label="Ad preview" className="rv-stage">
      <div className="rv-stage-head">
        <div role="group" aria-label="Preview platform" className="rv-platforms">
          {["Facebook", "Instagram"].map((each) => (
            <button key={each} type="button" aria-pressed={each === platform} onClick={() => setPlatform(each)} className="rv-toggle">
              {each}
            </button>
          ))}
        </div>
        <p aria-live="polite">{platform === placement ? "Selected for approval" : `Preview only · Approval stays on ${placement}`}</p>
      </div>
      <figure aria-label={`${platform} ad preview`} className={instagram ? "rv-feed rv-ig" : "rv-feed"}>
        <div className="rv-brand">
          <b aria-hidden="true">{name.slice(0, 1).toUpperCase()}</b>
          <div>
            <strong>{name}</strong>
            <p>Sponsored</p>
          </div>
        </div>
        {!instagram && caption}
        {picture}
        {foot}
        {instagram && caption}
      </figure>
    </section>
  );
}

/** Four lines of the caption, and the rest on request when there is more. */
function Caption({ text, description, tags }: { text: string; description: string; tags: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const words = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = words.current!;
    const observer = new ResizeObserver(() => {
      if (!target.classList.contains("rv-expanded")) setLong(target.scrollHeight > target.clientHeight + 1);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="rv-caption">
      <div ref={words} dir="auto" className={open ? "rv-copy rv-expanded" : "rv-copy"}>
        <span>{text}</span>
        {description && <p>{description}</p>}
        {tags && <div className="rv-tags">{tags}</div>}
      </div>
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rv-edit">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function Decision({ campaign, selection, placement, canDecide }: { campaign: Props["campaign"]; selection: Ads["selection"]; placement: string; canDecide: boolean }) {
  const router = useRouter();
  const { run, running, error } = useCommand();
  const { local, change } = useCampaignLocal(campaign.id);
  const { fingerprint, revision } = selection;
  // The tick belongs to exactly this content. When the content changes, it is gone.
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const checked = fingerprint !== null && checkedFor === fingerprint;
  const last = selection.decisions[0];
  const withdrawn = !selection.approved && last?.decision === "approved" && !last.standing;
  const returned = !selection.approved && last?.decision === "rejected" && last.fingerprint === fingerprint;

  const send = (decision: "approved" | "rejected", feedback: string | null) =>
    fingerprint &&
    run(decision, { fingerprint, revision, feedback }, (key) => decideAd(key, campaign.id, { decision, fingerprint, revision, feedback }), () => {
      setAsking(false);
      change({ content: { ...local.content, savedForLater: false } });
      if (decision === "approved") toast("Ad approved. Nothing is published yet.", "success");
    });

  function later() {
    change({ content: { ...local.content, savedForLater: true } });
    toast("Saved. The ad still waits for approval.", "success");
    router.push("/campaigns");
  }

  return (
    <aside aria-label="Approval" className="rv-card rv-approval">
      <small>{placement} · Selected placement</small>
      <h2>{selection.approved ? "This ad is approved" : returned ? "Changes were asked for" : "Approve this ad?"}</h2>
      <p>
        {selection.approved
          ? "Nothing is published yet, and nothing was spent. Publishing has its own approval."
          : returned
            ? last.feedback
              ? `“${last.feedback}”`
              : "Change the picture or text, or approve it as it is."
            : canDecide
              ? "Approving doesn't publish it or spend anything."
              : "An Owner or Editor decides."}
      </p>
      {withdrawn && <FormMessage tone="warning">The ad changed after it was approved, so it needs a new approval.</FormMessage>}
      {!selection.approved && selection.blockers.length > 0 && (
        <ul className="grid gap-1.5" aria-label="Still to do">
          {selection.blockers.map((blocker) => (
            <li key={blocker} className="flex gap-2">
              <WarningIcon className="mt-0.5 size-4 shrink-0 text-rusty-spice" />
              {waits[blocker] ?? "Something is still missing."}
            </li>
          ))}
        </ul>
      )}
      <div aria-live="polite" className="empty:hidden">
        {error && !asking && <StepFailure error={error} />}
      </div>
      {selection.approved ? (
        <Button asChild>
          <Link href={`/campaigns/${campaign.id}/publish`}>
            Continue to publish
            <ArrowIcon />
          </Link>
        </Button>
      ) : (
        canDecide && (
          <>
            <label className={selection.ready_for_approval ? undefined : "opacity-60"}>
              <input type="checkbox" checked={checked} disabled={!selection.ready_for_approval} onChange={(event) => setCheckedFor(event.target.checked ? fingerprint : null)} />
              I&apos;ve checked picture and text.
            </label>
            <Button disabled={!checked || !selection.ready_for_approval || running !== null} loading={running === "approved"} loadingText="Approving…" onClick={() => send("approved", null)}>
              <CheckIcon strokeWidth={2.4} />
              Approve ad
            </Button>
            <Button variant="outline" disabled={fingerprint === null || running !== null} onClick={() => setAsking(true)}>
              <EditIcon />
              Ask for changes
            </Button>
          </>
        )
      )}
      {!selection.approved && canDecide && (
        <button type="button" className="rv-edit" onClick={later}>
          Save for later
        </button>
      )}
      {asking && (
        <AskDialog
          title="Ask for changes"
          description="Your team reads this here and in Photos & ads. AdAura changes nothing by itself."
          fields={[{ name: "feedback", label: "What should change?", type: "textarea", maxLength: 1000 }]}
          submit="Ask for changes"
          pending={running === "rejected"}
          pendingText="Saving…"
          error={error?.text}
          onSubmit={({ feedback }) => feedback.trim() && send("rejected", feedback.trim())}
          onClose={() => setAsking(false)}
        />
      )}
    </aside>
  );
}
