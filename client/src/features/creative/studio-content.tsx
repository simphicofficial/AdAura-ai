"use client";

import { useOrganization } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import { type ContentLocal, type Copy, useCampaignLocal } from "@/features/campaigns/campaign-local";
import type { ItemOut, QuoteOut, SetDetailOut } from "@/features/shared/api-types";
import { makeAgain } from "./ad-actions";
import { RewriteStatus } from "./ad-text";
import { ctaLabels, ctasFor } from "./ad-words";
import { ctaCode, destination, formatTags, fromApi, guidanceFrom, intentFor, intents, LIMITS, sameText, toApi } from "./drafts";
import { HistorySheet } from "./history-sheet";
import type { Ads } from "./load-ads";
import { credits, PriceNote } from "./price";
import { StepFailure } from "./step-rail";
import { ReviewNote, StudioSection } from "./studio";
import type { PictureText } from "./picture-text";
import { finishAd } from "./studio-actions";
import { useCommand } from "./use-command";

type Field = keyof Copy | "url" | "difference";
type Props = {
  campaign: { id: string; name: string; product: string; objective: string };
  brand: string;
  set: SetDetailOut;
  picture: ItemOut;
  texts: ItemOut[];
  selection: Ads["selection"];
  /** What rewriting one text costs. */
  quote: QuoteOut | null;
  canEdit: boolean;
  art: ReactNode;
  /** The words the picture should carry, when it does not carry them yet. */
  newText?: PictureText;
  onEditImage: () => void;
};

const problems: Record<string, Field> = { primary_text: "caption", headline: "headline", description: "description", hashtags: "hashtags", cta: "cta", destination_url: "url" };

/**
 * The Content half of Photos & ads. Drafts begin as the texts AdAura made; what the member changes stays in
 * this browser until "Continue to review", which stores it as a new version of that text. "Regenerate draft"
 * has AdAura write the chosen text again from the direction (FR-057, FR-063).
 */
export function StudioContent({ campaign, brand, set, picture, texts, selection, quote, canEdit, art, newText, onEditImage }: Props) {
  const { local, change } = useCampaignLocal(campaign.id);
  const { organization } = useOrganization();
  const { run, running, error } = useCommand();
  const router = useRouter();
  const form = useRef<HTMLFieldSetElement>(null);
  const [asking, setAsking] = useState(false);
  const brands = useId();

  const stored = texts.map((item, index) => fromApi(item.version!.copy_text!, index));
  const kept = local.content ?? {};
  // Drafts belong to the set they were written for. A newer set brings its own.
  const current = kept.set === set.id;
  const drafts = stored.map((text, index) => (current && kept.drafts?.[index]) || text);
  const active = Math.min((current ? kept.active : undefined) ?? Math.max(texts.findIndex((item) => item.selected), 0), texts.length - 1);
  const own = (current && kept.own) || drafts[active];
  const mode = kept.mode ?? "ai";
  const copy = mode === "own" ? own : drafts[active];
  const intent = kept.intent ?? intentFor(campaign.objective);
  const name = organization?.name ?? brand;

  const patch = (next: ContentLocal) => change({ content: { ...kept, set: set.id, ...(current ? {} : { drafts: undefined, own: undefined, active: undefined }), ...next } });
  const write = (key: keyof Copy, value: string) => (mode === "own" ? patch({ own: { ...own, [key]: value } }) : patch({ drafts: drafts.map((each, index) => (index === active ? { ...each, [key]: value } : each)) }));

  function report(field: Field, message: string) {
    const input = form.current?.querySelector<HTMLInputElement>(`[name="${field}"]`);
    if (!input) return;
    input.setCustomValidity(message);
    input.reportValidity();
    input.focus();
  }

  function rewrite() {
    const difference = kept.difference?.trim() ?? "";
    if (!difference) return report("difference", "Add one specific detail about your product.");
    const version = item.version!.number;
    const guidance = guidanceFrom({ intent, difference, competitor: kept.competitor ?? "", focus: kept.focus ?? "" });
    if (quote)
      run("rewrite", { item: item.id, version, guidance }, (key) => makeAgain(key, { campaignId: campaign.id, setId: set.id, itemId: item.id, version }, quote.rate_version, { guidance }), () => {
        // The new text takes the place of what was changed by hand.
        patch({ active, drafts: drafts.map((each, index) => (index === active || each === stored[index] ? null : each)) });
        document.querySelector(".gs-variants")?.scrollIntoView({ block: "nearest" });
      });
  }

  const item = texts[active];
  const writing = item.operation?.status === "running";
  const approvalNote = selection.approved && item.selected ? "This text is part of the approved ad. A new version withdraws the approval." : null;
  const changed = !sameText(copy, item.version!.copy_text!, campaign.objective);
  const link = kept.url ?? selection.destination_url ?? "";
  const url = destination(link);
  const chosen = picture.selected && item.selected && url === selection.destination_url;

  function check(): boolean {
    for (const key of ["headline", "caption", "description", "cta"] as const) {
      if (!copy[key].trim()) return report(key, "Complete this field before review."), false;
    }
    if (!url) return report("url", "Enter a full http:// or https:// destination link."), false;
    if (!changed) return true;
    // The API refuses longer texts than Facebook Feed shows in full, so say it at the field.
    for (const key of ["caption", "description"] as const) {
      const { length } = copy[key].trim();
      if (length > LIMITS[key]) return report(key, `Shorten this to ${LIMITS[key]} characters before review. It has ${length}.`), false;
    }
    if (formatTags(copy.hashtags).length > LIMITS.hashtags) return report("hashtags", `Use up to ${LIMITS.hashtags} hashtags.`), false;
    if (!ctaCode(copy.cta, campaign.objective)) {
      const offered = (ctasFor[campaign.objective] ?? []).map((code) => ctaLabels[code]).join(", ");
      return report("cta", `Facebook offers these buttons for this objective: ${offered}.`), false;
    }
    return true;
  }

  function send() {
    setAsking(false);
    const ad = {
      setId: set.id,
      picture: { itemId: picture.id, version: picture.version!.number, versionId: picture.version!.id },
      pictureText: newText,
      text: { itemId: item.id, version: item.version!.number, versionId: item.version!.id },
      copy: changed ? toApi(copy, campaign.objective) : null,
      revision: selection.revision,
      link: url,
      chosen,
    };
    run("review", ad, (key) => finishAd(key, campaign.id, ad), () => {
      // The ad has the link now, and a teammate may change it.
      patch({ savedForLater: false, url: undefined });
      if (newText !== undefined) change({ image: { ...local.image, overlay: undefined, overlayText: undefined } });
      router.push(`/campaigns/${campaign.id}/review`);
    });
  }

  function commit() {
    if (!check()) return;
    if (selection.approved && (changed || newText !== undefined || !chosen)) setAsking(true);
    else send();
  }

  const field = (title: string, key: Exclude<Field, "difference" | "style">, value: string, onChange: (value: string) => void, { multi, ...limits }: { multi?: boolean; maxLength?: number; placeholder?: string; type?: string; list?: string }) => {
    const Control = multi ? "textarea" : "input";
    return (
      <label>
        {title}
        <Control
          name={key}
          dir="auto"
          value={value}
          onChange={(event) => {
            event.target.setCustomValidity("");
            onChange(event.target.value);
          }}
          {...limits}
        />
      </label>
    );
  };

  const tags = formatTags(copy.hashtags).join(" ");
  const body = [copy.caption.trim(), tags].filter(Boolean).join("\n");
  const caption = (
    <p dir="auto" className="gs-caption">
      {body || "Your caption will appear here."}
    </p>
  );
  const first = mode === "own" ? 2 : 3;
  const found = error && Object.entries(problems).find(([api]) => error.fields[api] || error.findings.some((finding) => finding.field === api))?.[1];

  return (
    <>
      <fieldset ref={form} disabled={!canEdit || writing} className="gs-form">
        <legend className="sr-only">The words of your ad</legend>
        <ReviewNote selection={selection} />
        <StudioSection number={1} title={mode === "own" ? "Ad content" : "Content direction"} hint={mode === "own" ? "Write your own copy or switch back to your generated drafts." : "Choose your writing method and the action you want customers to take."}>
          <div role="group" aria-label="Writing method" className="gs-modes">
            <button type="button" aria-pressed={mode === "ai"} onClick={() => patch({ mode: "ai" })}>
              AI drafts
            </button>
            <button type="button" aria-pressed={mode === "own"} onClick={() => patch({ mode: "own", own })}>
              Write my own
            </button>
          </div>
          {mode === "ai" && (
            <>
              <label>
                Intent
                <select name="intent" value={intent} onChange={(event) => patch({ intent: event.target.value })}>
                  {intents.map((each) => (
                    <option key={each}>{each}</option>
                  ))}
                </select>
              </label>
              <label>
                What makes your product different?
                <textarea
                  name="difference"
                  maxLength={240}
                  placeholder="For example, hand-stitched details or custom sizing"
                  value={kept.difference ?? ""}
                  onChange={(event) => {
                    event.target.setCustomValidity("");
                    patch({ difference: event.target.value });
                  }}
                />
              </label>
              <div className="gs-pair">
                <label>
                  Competitor (optional)
                  <input name="competitor" maxLength={60} placeholder="Brand or website" value={kept.competitor ?? ""} onChange={(event) => patch({ competitor: event.target.value })} />
                </label>
                <label>
                  What do they emphasize?
                  <input name="focus" maxLength={140} placeholder="Price, trends, materials…" value={kept.focus ?? ""} onChange={(event) => patch({ focus: event.target.value })} />
                </label>
              </div>
              <p>{quote?.affordable ? <>AdAura writes the chosen draft again from these details. Charged only when the new text is ready. {approvalNote}</> : <PriceNote quote={quote} />}</p>
              <RewriteStatus item={item} />
              {error?.name === "rewrite" && <StepFailure error={error.code === "invalid_request" ? { ...error, text: "Use your own words here, without links." } : error} />}
              <div className="gs-inline">
                <button type="button" className="gs-primary" onClick={rewrite} disabled={!quote?.affordable || running !== null} aria-busy={running === "rewrite" || writing || undefined}>
                  Regenerate draft{quote && ` · ${credits(quote.credits)}`}
                </button>
                {item.version!.number > 1 && (
                  <HistorySheet
                    {...{ campaignId: campaign.id, setId: set.id, item, canEdit, approvalNote }}
                    trigger={
                      <button type="button" className="gs-link">
                        Restore previous draft
                      </button>
                    }
                  />
                )}
              </div>
            </>
          )}
        </StudioSection>

        {mode === "ai" && (
          <StudioSection number={2} title="Choose a draft" hint="Edits stay with each version when you switch.">
            <div className="gs-variants">
              {drafts.map((each, index) => (
                <button key={index} type="button" className="gs-variant" aria-pressed={index === active} onClick={() => patch({ active: index })}>
                  <small>
                    0{index + 1} / {each.style}
                  </small>
                  <strong dir="auto">{each.headline}</strong>
                  <p dir="auto">{each.caption}</p>
                </button>
              ))}
            </div>
          </StudioSection>
        )}

        <StudioSection number={first} title="Edit your copy" hint="Check the text and adjust any field before review.">
          {field("Headline", "headline", copy.headline, (value) => write("headline", value), { placeholder: "Product headline", maxLength: 40 })}
          {field("Ad caption", "caption", copy.caption, (value) => write("caption", value), { multi: true, placeholder: "Write a caption…", maxLength: 1500 })}
          {field("Product description", "description", copy.description, (value) => write("description", value), { multi: true, placeholder: "Key details about this product", maxLength: 500 })}
          {field("Hashtags", "hashtags", copy.hashtags, (value) => write("hashtags", value), { placeholder: "#YourBrand #NewCollection", maxLength: 240 })}
        </StudioSection>

        <StudioSection number={first + 1} title="Call to action" hint="The words on the button, and the page that opens when a customer taps it.">
          <div className="gs-pair">
            {field("Button text", "cta", copy.cta, (value) => write("cta", value), { placeholder: "Shop now", maxLength: 40, list: brands })}
            {field("Destination link", "url", link, (value) => patch({ url: value }), { type: "url", placeholder: "https://yourstore.com/product", maxLength: 2048 })}
          </div>
          <datalist id={brands}>
            {(ctasFor[campaign.objective] ?? []).map((code) => (
              <option key={code} value={ctaLabels[code]} />
            ))}
          </datalist>
        </StudioSection>
      </fieldset>

      <aside aria-label="Ad preview" className="gs-proof">
        <div className="gs-line">
          <h2>Ad preview</h2>
          <small>Facebook Feed</small>
        </div>
        <div className="gs-feed">
          <div className="gs-line">
            <strong>{name}</strong>
            <p>Sponsored</p>
          </div>
          {caption}
          <div className="gs-art">{art}</div>
          <div className="gs-copy">
            <strong dir="auto">{copy.headline || campaign.product}</strong>
            <p dir="auto">{copy.description}</p>
            {copy.cta &&
              (url ? (
                <a href={url} target="_blank" rel="noopener noreferrer" className="gs-cta">
                  {copy.cta}
                </a>
              ) : (
                <span className="gs-cta">{copy.cta}</span>
              ))}
          </div>
        </div>
        <p>Caption and hashtags above the image. Product details below.</p>
        <div aria-live="polite" className="empty:hidden">
          {error && error.name !== "rewrite" && <StepFailure error={found ? { ...error, text: `Check the ${found === "cta" ? "button text" : found}: ${error.text}` } : error} />}
        </div>
        <div className="gs-actions">
          <button type="button" className="gs-link" onClick={onEditImage}>
            ← Edit image
          </button>
          {canEdit && (
            <button type="button" className="gs-primary" onClick={commit} disabled={running !== null || writing} aria-busy={running === "review" || undefined}>
              {running === "review" ? "Saving…" : "Continue to review →"}
            </button>
          )}
        </div>
      </aside>

      {asking && <AskDialog title="Change the approved ad?" description="The approval is withdrawn, and the new version needs its own approval." submit="Change the ad" onSubmit={send} onClose={() => setAsking(false)} />}
    </>
  );
}
