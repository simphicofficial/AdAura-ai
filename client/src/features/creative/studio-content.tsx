"use client";

import { useOrganization } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import { type ContentLocal, type Copy, useCampaignLocal } from "@/features/campaigns/campaign-local";
import type { ItemOut, SetDetailOut } from "@/features/shared/api-types";
import { ctaLabels, ctasFor } from "./ad-words";
import { ctaCode, destination, formatTags, fromApi, intentFor, intents, LIMITS, sameText, toApi, writeDrafts } from "./drafts";
import type { Ads } from "./load-ads";
import { StepFailure } from "./step-rail";
import { ReviewNote, StudioSection } from "./studio";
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
  canEdit: boolean;
  art: ReactNode;
  onEditImage: () => void;
};

const problems: Record<string, Field> = { primary_text: "caption", headline: "headline", description: "description", hashtags: "hashtags", cta: "cta" };

/**
 * The Content half of Photos & ads. Drafts begin as the texts AdAura made; what the member changes stays in
 * this browser until "Continue to review", which stores it as a new version of that text.
 */
export function StudioContent({ campaign, brand, set, picture, texts, selection, canEdit, art, onEditImage }: Props) {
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
  const drafts = (current && kept.drafts?.length === stored.length && kept.drafts) || stored;
  const active = Math.min((current ? kept.active : undefined) ?? Math.max(texts.findIndex((item) => item.selected), 0), texts.length - 1);
  const own = (current && kept.own) || drafts[active];
  const mode = kept.mode ?? "ai";
  const copy = mode === "own" ? own : drafts[active];
  const intent = kept.intent ?? intentFor(campaign.objective);
  const platform = kept.platform ?? "Facebook";
  const name = organization?.name ?? brand;

  const patch = (next: ContentLocal) => change({ content: { ...kept, set: set.id, ...(current ? {} : { drafts: undefined, previous: undefined, own: undefined, active: undefined }), ...next } });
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
    const round = (kept.round ?? 0) + 1;
    patch({ previous: drafts, active: 0, round, drafts: writeDrafts({ product: campaign.product, brand: name, name: campaign.name, difference, focus: kept.focus ?? "", intent, objective: campaign.objective, round: round - 1 }).slice(0, stored.length) });
    document.querySelector(".gs-variants")?.scrollIntoView({ block: "nearest" });
  }

  const item = texts[active];
  const changed = !sameText(copy, item.version!.copy_text!, campaign.objective);
  const chosen = picture.selected && item.selected;

  function check(): boolean {
    for (const key of ["headline", "caption", "description", "cta"] as const) {
      if (!copy[key].trim()) return report(key, "Complete this field before review."), false;
    }
    if (!destination(kept.url ?? "")) return report("url", "Enter a full http:// or https:// destination link."), false;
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
      pictureVersion: picture.version!.id,
      text: { itemId: item.id, version: item.version!.number, versionId: item.version!.id },
      copy: changed ? toApi(copy, campaign.objective) : null,
      revision: selection.revision,
      chosen,
    };
    run("review", ad, (key) => finishAd(key, campaign.id, ad), () => {
      patch({ savedForLater: false });
      router.push(`/campaigns/${campaign.id}/review`);
    });
  }

  function commit() {
    if (!check()) return;
    if (selection.approved && (changed || !chosen)) setAsking(true);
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
  const instagram = platform === "Instagram";
  const body = [copy.caption.trim(), instagram ? copy.description.trim() : "", tags].filter(Boolean).join(instagram ? "\n\n" : "\n");
  const url = destination(kept.url ?? "");
  const caption = (
    <p dir="auto" className="gs-caption">
      {body || "Your caption will appear here."}
    </p>
  );
  const first = mode === "own" ? 2 : 3;
  const found = error && Object.entries(problems).find(([api]) => error.fields[api] || error.findings.some((finding) => finding.field === api))?.[1];

  return (
    <>
      <fieldset ref={form} disabled={!canEdit} className="gs-form">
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
                  <input name="competitor" maxLength={240} placeholder="Brand or website" value={kept.competitor ?? ""} onChange={(event) => patch({ competitor: event.target.value })} />
                </label>
                <label>
                  What do they emphasize?
                  <input name="focus" maxLength={240} placeholder="Price, trends, materials…" value={kept.focus ?? ""} onChange={(event) => patch({ focus: event.target.value })} />
                </label>
              </div>
              <p>Free · New drafts are written in your browser from these details. No websites are scanned.</p>
              <div className="gs-inline">
                <button type="button" className="gs-primary" onClick={rewrite}>
                  Regenerate drafts
                </button>
                {current && kept.previous && (
                  <button type="button" className="gs-link" onClick={() => patch({ drafts: kept.previous, previous: drafts, active: 0 })}>
                    Restore previous drafts
                  </button>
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

        <StudioSection number={first + 1} title="Call to action" hint="The preview adapts automatically to the selected platform.">
          <div className="gs-pair">
            {field("Button text", "cta", copy.cta, (value) => write("cta", value), { placeholder: "Shop now", maxLength: 40, list: brands })}
            <label>
              Platform
              <select name="platform" value={platform} onChange={(event) => patch({ platform: event.target.value })}>
                <option>Facebook</option>
                <option>Instagram</option>
              </select>
            </label>
          </div>
          <datalist id={brands}>
            {(ctasFor[campaign.objective] ?? []).map((code) => (
              <option key={code} value={ctaLabels[code]} />
            ))}
          </datalist>
          {field("Destination link", "url", kept.url ?? "", (value) => patch({ url: value }), { type: "url", placeholder: "https://yourstore.com/product", maxLength: 2048 })}
        </StudioSection>
      </fieldset>

      <aside aria-label="Ad preview" className="gs-proof">
        <div className="gs-line">
          <h2>Ad preview</h2>
          <small>{platform} feed</small>
        </div>
        <div className="gs-feed">
          <div className="gs-line">
            <strong>{name}</strong>
            <p>Sponsored</p>
          </div>
          {!instagram && caption}
          <div className="gs-art">{art}</div>
          {instagram && caption}
          <div className="gs-copy">
            <strong dir="auto">{copy.headline || campaign.product}</strong>
            {!instagram && <p dir="auto">{copy.description}</p>}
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
        <p>{instagram ? "Caption, description and hashtags below the image. AdAura publishes to Facebook Feed for now." : "Caption and hashtags above the image. Product details below."}</p>
        <div aria-live="polite" className="empty:hidden">
          {error && <StepFailure error={found ? { ...error, text: `Check the ${found === "cta" ? "button text" : found}: ${error.text}` } : error} />}
        </div>
        <div className="gs-actions">
          <button type="button" className="gs-link" onClick={onEditImage}>
            ← Edit image
          </button>
          {canEdit && (
            <button type="button" className="gs-primary" onClick={commit} disabled={running !== null} aria-busy={running !== null || undefined}>
              {running ? "Saving…" : "Continue to review →"}
            </button>
          )}
        </div>
      </aside>

      {asking && <AskDialog title="Change the approved ad?" description="The approval is withdrawn, and the new version needs its own approval." submit="Change the ad" onSubmit={send} onClose={() => setAsking(false)} />}
    </>
  );
}
