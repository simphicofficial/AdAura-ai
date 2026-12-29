"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import { toast } from "@/components/app/toast";
import { TwinLoader } from "@/components/brand/twin-loader";
import { useCampaignLocal, type ImageLocal } from "@/features/campaigns/campaign-local";
import type { QuoteOut, SetQuoteOut } from "@/features/shared/api-types";
import { FollowWork } from "@/features/shared/follow-jobs";
import { makeAds, readAds } from "./ad-actions";
import { itemName, setMark, setWorking } from "./ad-words";
import { Artboard, BackdropSwatch } from "./artboard";
import type { Ads } from "./load-ads";
import type { SavedImages } from "./load-product-images";
import { UploadModel } from "./new-model";
import { shownText, storedText, textChange } from "./picture-text";
import { credits, PriceNote } from "./price";
import { StepFailure } from "./step-rail";
import { prepareAds } from "./studio-actions";
import { type Backdrop, backdrops, type Scene, shrink, type Spot } from "./studio-canvas";
import { StudioContent } from "./studio-content";
import { useCommand } from "./use-command";
import { counts, IMAGE_TYPES, useImageUploads } from "./use-image-uploads";

export type StudioModel = { id: string; name: string; src: string };

type Props = {
  campaign: { id: string; name: string; product: string; objective: string; onModel: boolean };
  brand: string;
  saved: SavedImages;
  models: StudioModel[];
  moreModels: boolean;
  chosenModel: string | null;
  ads: Ads;
  pictures: Record<string, string>;
  /** By picture that carries text: the asset of the same picture without it. */
  clean: Record<string, string>;
  /** The brand's colour, which the text on a picture is set on. */
  accent: string | null;
  consent: { statement_version: string; text: string } | null;
  modelQuote: QuoteOut | null;
  /** What rewriting one text costs. */
  rewriteQuote: QuoteOut | null;
  canEdit: boolean;
  /** Opened at the texts, from "Edit content" on the review. */
  startAtContent: boolean;
};

const spots: Spot[] = ["None", "Top left", "Centre", "Bottom left"];
/** What the painter is told for each setting on the screen. */
const settings: Record<string, string> = {
  Sandstone: "Warm sandstone backdrop with soft, angled sunlight",
  Daylight: "Bright, neutral backdrop in soft daylight",
  Olive: "Muted olive green backdrop with soft, angled light",
  Midnight: "Deep midnight blue backdrop with quiet, low light",
};

export function StudioSection({ number, title, hint, children }: { number: number; title: string; hint: string; children: ReactNode }) {
  const id = `studio-${number}`;
  return (
    <section aria-labelledby={id} className="gs-card">
      <div className="gs-heading">
        <small aria-hidden="true">0{number}</small>
        <div>
          <h2 id={id}>{title}</h2>
          <p>{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/** What the reviewer asked for, above the parts to change. */
export function ReviewNote({ selection }: { selection: Ads["selection"] }) {
  const last = selection.decisions[0];
  if (selection.approved || last?.decision !== "rejected" || last.fingerprint !== selection.fingerprint || !last.feedback) return null;
  return (
    <section className="gs-card">
      <h2>Review note</h2>
      <p>{last.feedback}</p>
    </section>
  );
}

/** The backdrop made from a description: the prototype's colours for warm, sea and forest words, else one of the words' own. */
function hueOf(prompt: string): number {
  if (/sun|warm|desert/.test(prompt)) return 28;
  if (/sea|sky|blue/.test(prompt)) return 209;
  if (/forest|green/.test(prompt)) return 110;
  return Array.from(prompt).reduce((n, char) => (n * 31 + char.charCodeAt(0)) % 360, 0);
}

function backdropsOf({ made, picture }: ImageLocal): Backdrop[] {
  const extra: Backdrop[] = [];
  if (made) extra.push({ name: "Generated", from: `hsl(${made.hue},45%,91%)`, to: `hsl(${made.hue + made.round * 13},36%,42%)`, turn: made.round });
  if (picture) extra.push({ name: "Uploaded", from: "", to: "", picture });
  return [...backdrops, ...extra];
}

/**
 * Photos & ads, as in the prototype's studio: photos, model, background and text on the left, the picture on
 * the right, then the texts. Photos, models, pictures and texts are the campaign's own on the API. The
 * background's look stays in this browser (docs/agent/CONFLICTS.md). The text on the picture is shown here
 * and becomes part of the picture with "Continue to review" (FR-050).
 */
export function Studio(props: Props) {
  const { campaign, saved, models, moreModels, chosenModel, ads, pictures, clean, accent, consent, modelQuote, canEdit, startAtContent } = props;
  const { set } = ads;
  const router = useRouter();
  const { local, change } = useCampaignLocal(campaign.id);
  const image = local.image ?? {};
  const uploads = useImageUploads(saved.images, saved.maxImages);
  const [main, setMain] = useState(saved.mainId);
  const [model, setModel] = useState(campaign.onModel ? (chosenModel ?? models[0]?.id ?? "") : "");
  /** A photo, model or background changed since the pictures were made. */
  const [touched, setTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [portrait, setPortrait] = useState("");
  const [describe, setDescribe] = useState<string | null>(null);
  const [overlayRound, setOverlayRound] = useState(0);
  const [pictureId, setPictureId] = useState<string | null>(null);
  const [offer, setOffer] = useState<{ revision: number; quotes: SetQuoteOut[] } | null>(null);
  const [problem, setProblem] = useState<{ text: string; code: string; stale?: boolean } | null>(null);
  const [preparing, startPreparing] = useTransition();
  const { run, running, error } = useCommand();
  const prepareKey = useRef<string | null>(null);

  const working = set?.status === "running";
  const visuals = (set?.current ? set.items : []).filter((item) => item.kind === "visual" && item.status === "ready" && pictures[item.version?.asset_id ?? ""]);
  const picture = visuals.find((item) => item.id === pictureId) ?? visuals.find((item) => item.selected) ?? visuals[0];
  const texts = (set?.current ? set.items : []).filter((item) => item.kind === "copy" && item.status === "ready" && item.version?.copy_text);
  const ready = Boolean(picture && !working && !touched);
  const [tab, setTab] = useState<"image" | "content">(startAtContent && visuals.length > 0 && texts.length > 0 ? "content" : "image");

  const held = uploads.images.filter(counts);
  const mainPhoto = held.find((each) => each.key === main || each.assetId === main) ?? held[0];
  const allBackdrops = backdropsOf(image);
  const backdrop = allBackdrops.find((each) => each.name === image.background) ?? allBackdrops[0];
  const stored = storedText(ready ? picture : undefined);
  const { spot, text: overlayText } = shownText(stored, image);
  const newText = textChange(stored, { spot, text: overlayText });
  const cleanPicture = picture && pictures[clean[picture.id] ?? ""];
  const prompt = describe ?? image.describe ?? "";
  const scene: Scene = {
    finished: ready ? ((newText !== undefined && cleanPicture) || pictures[picture!.version!.asset_id!]) : undefined,
    photo: mainPhoto?.src ?? undefined,
    model: models.find((each) => each.id === model)?.src,
    backdrop,
    overlay: newText ? { ...newText, colour: accent } : undefined,
  };
  const art = <Artboard scene={scene} label={ready ? `${itemName(picture!)} of your ad` : "Preview of your photo on the chosen background"} />;

  const patch = (next: Partial<ImageLocal>) => change({ image: { ...image, ...next } });
  function redo(update: () => void) {
    update();
    setTouched(true);
  }

  function show(next: "image" | "content") {
    if (next === "content" && !(ready && texts.length > 0)) return toast(working ? "Your ads are still being made." : "Generate an image before continuing.", "warning");
    setTab(next);
  }

  function generateBackdrop() {
    const words = prompt.trim();
    if (!words) return toast("Describe a background first.", "warning");
    redo(() => patch({ describe: words, background: "Generated", made: { hue: hueOf(words.toLowerCase()), round: (image.made?.round ?? 0) + 1 } }));
  }

  async function uploadBackdrop(file: File | undefined) {
    if (!file) return;
    try {
      const small = await shrink(file);
      redo(() => patch({ picture: small, background: "Uploaded" }));
    } catch {
      toast("This picture cannot be read. Try a JPG, PNG or WebP.", "warning");
    }
  }

  function generateOverlay() {
    const options = [`Discover ${campaign.product}`, `The ${props.brand} edit`, `New in · ${campaign.product}`, campaign.name];
    setOverlayRound(overlayRound + 1);
    patch({ overlayText: options[overlayRound % options.length].slice(0, 55), overlay: spot === "None" ? "Bottom left" : spot });
  }

  /** Saves what is on the screen, then offers the price, or opens the step that is still missing. Nothing is paid before the member agrees. */
  function generate(toModels = false) {
    if (!mainPhoto) return toast("Upload a product photo first.", "warning");
    const waiting = held.find((each) => each.status !== "ready");
    if (waiting) return toast(waiting.status === "failed" ? "Try the failed upload again, or remove it." : "Your photos are still being checked.", "warning");
    if (!campaign.onModel && model && !toModels) return toast("The approved plan shows the product alone. Select Product only, or change Creative direction in the brief.", "warning");
    const assetIds = held.map((each) => each.assetId!);
    const mainId = mainPhoto.assetId!;
    const changed = assetIds.join() !== saved.images.map((each) => each.id).join() || mainId !== saved.mainId;
    setProblem(null);
    prepareKey.current ??= crypto.randomUUID();
    const key = prepareKey.current;
    startPreparing(async () => {
      const result = await prepareAds(key, campaign.id, { photos: changed ? { assetIds, mainId, revision: saved.revision } : null, modelId: toModels ? null : model || null }).catch(() => null);
      if (result) prepareKey.current = null;
      if (!result?.ok) return setProblem({ text: result?.message ?? "AdAura could not be reached. Check your connection and try again.", code: result?.code ?? "", stale: result?.code === "stale_revision" });
      if (toModels) return router.push(`/campaigns/${campaign.id}/model`);
      if (result.next === "ready") return setOffer(result);
      toast(result.next === "fitting" ? "Check how the product looks on the model first." : "Choose a model first.");
      router.push(`/campaigns/${campaign.id}/${result.next}`);
    });
  }

  const sceneWords = (backdrop.name === "Generated" ? (image.describe ?? "") : backdrop.name === "Uploaded" ? prompt.trim() : `${settings[backdrop.name]}${prompt.trim() ? `. ${prompt.trim()}` : ""}`).slice(0, 200);
  const label = (quote: SetQuoteOut) => `${quote.target_visuals} pictures and 3 texts · ${credits(quote.credits)}`;
  const affordable = offer?.quotes.filter((quote) => quote.affordable) ?? [];

  function make(choice: string) {
    const quote = affordable.find((each) => label(each) === choice);
    if (!quote || !offer) return;
    const wanted = { visuals: quote.target_visuals, tones: [] as string[], scene: sceneWords, token: quote.quote_token, revision: offer.revision };
    run("make", wanted, (key) => makeAds(key, campaign.id, wanted), () => {
      setOffer(null);
      setTouched(false);
      setPictureId(null);
    });
  }

  function download() {
    const canvas = document.querySelector<HTMLCanvasElement>(".gs-art canvas");
    try {
      const link = document.createElement("a");
      link.href = canvas!.toDataURL("image/png");
      link.download = `AdAura-v${ads.sets.length}.png`;
      link.click();
    } catch {
      toast("This picture cannot be downloaded from here. Open it in the ad studio.", "warning");
    }
  }

  const tabs = (
    <div role="group" aria-label="Photos and ads" className="gs-tabs">
      <button type="button" aria-pressed={tab === "image"} onClick={() => show("image")}>
        01 Image
      </button>
      <button type="button" aria-pressed={tab === "content"} onClick={() => show("content")}>
        02 Content
      </button>
    </div>
  );
  const mark = set ? setMark(set) : "";
  const follow = set && setWorking(set) && <FollowWork key={mark} check={() => readAds(campaign.id, set.id, mark)} />;

  if (tab === "content" && picture && texts.length > 0)
    return (
      <>
        {follow}
        <div className="gs">
          {tabs}
          <StudioContent {...{ campaign, brand: props.brand, set: set!, picture, texts, selection: ads.selection, quote: props.rewriteQuote, canEdit, art, newText }} onEditImage={() => show("image")} />
        </div>
      </>
    );

  return (
    <>
      {follow}
      <div className="gs">
        {tabs}
        <fieldset disabled={!canEdit} className="gs-form">
          <legend className="sr-only">What the picture is made from</legend>
          <ReviewNote selection={ads.selection} />
          <StudioSection number={1} title="Product photos" hint="Upload your item and select the main photo.">
            {uploads.error && <StepFailure error={{ text: uploads.error }} />}
            <ul className="gs-library" aria-label="Product photos">
              {uploads.images.map((each, index) => {
                const isMain = each === mainPhoto;
                const busy = each.status === "uploading" || each.status === "checking";
                return (
                  <li key={each.key} className="contents">
                    <div>
                      <button type="button" className="gs-photo w-full" aria-pressed={isMain} aria-label={isMain ? `Main photo, ${each.name}` : `Make ${each.name} the main photo`} disabled={each.status === "rejected"} onClick={() => redo(() => setMain(each.key))}>
                        {each.src ? (
                          // Signed links change on every visit and cannot go through the image optimizer.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={each.src} alt="" />
                        ) : (
                          <span className="!static grid aspect-[4/5] place-items-center">No preview</span>
                        )}
                        <span role={busy ? "status" : undefined}>{busy ? (each.status === "uploading" ? "Uploading" : "Checking") : isMain ? "Main" : `0${index + 1}`}</span>
                      </button>
                      {each.message && <p className="problem mt-1">{each.message}</p>}
                      {each.message && (
                        <span className="gs-inline">
                          {each.status === "failed" && (
                            <button type="button" className="gs-link" onClick={() => uploads.retry(each)}>
                              Try again
                            </button>
                          )}
                          <button type="button" className="gs-link" aria-label={`Remove ${each.name}`} onClick={() => uploads.remove(each.key)}>
                            Remove
                          </button>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
              {held.length < saved.maxImages && canEdit && (
                <li className="contents">
                  <PickFile
                    className="gs-upload"
                    label="Choose product photos"
                    multiple
                    onFiles={(files) => {
                      uploads.add(files);
                      setTouched(true);
                    }}
                  >
                    <b aria-hidden="true">＋</b>
                    Add photos
                  </PickFile>
                </li>
              )}
            </ul>
            <div className="gs-line">
              <p>
                {held.length} of {saved.maxImages} photos · JPG, PNG or WebP up to 10 MB each
              </p>
              {mainPhoto && canEdit && (
                <button type="button" className="gs-link" onClick={() => redo(() => uploads.remove(mainPhoto.key))}>
                  Remove main
                </button>
              )}
            </div>
          </StudioSection>

          <StudioSection number={2} title="Model" hint="Select a reference, create a profile with a portrait or show the product alone.">
            <div className="gs-library">
              <button type="button" className="gs-model" aria-pressed={!model} onClick={() => redo(() => setModel(""))}>
                <span aria-hidden="true">○</span>
                Product only
              </button>
              {models.map((each) => (
                <button key={each.id} type="button" className="gs-model" aria-pressed={model === each.id} onClick={() => redo(() => setModel(each.id))}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={each.src} alt="" />
                  {each.name}
                </button>
              ))}
            </div>
            <div className="gs-inline">
              <button type="button" className="gs-link" aria-expanded={creating} onClick={() => setCreating(!creating)}>
                {creating ? "Cancel" : "＋ Create a model"}
              </button>
              {creating && (
                <>
                  <input aria-label="Model name" placeholder="Model name" maxLength={28} value={portrait} onChange={(event) => setPortrait(event.target.value)} />
                  <UploadModel campaignId={campaign.id} consent={consent} name={portrait.trim()} trigger={<button type="button">Upload portrait</button>} />
                </>
              )}
              {(creating || moreModels) && (
                // Unsaved photos are stored on the way out.
                <button type="button" className="gs-link" disabled={preparing} onClick={() => (uploads.images.length > saved.images.length ? generate(true) : router.push(`/campaigns/${campaign.id}/model`))}>
                  {moreModels ? "See all models" : modelQuote ? `Describe one for ${credits(modelQuote.credits)}` : "Describe one"} →
                </button>
              )}
            </div>
          </StudioSection>

          <StudioSection number={3} title="Background" hint="Choose a setting or generate a colour and light pattern from a prompt.">
            <div className="gs-four">
              {allBackdrops.map((each) => (
                <button key={each.name} type="button" className="gs-model" aria-pressed={backdrop.name === each.name} onClick={() => redo(() => patch({ background: each.name }))}>
                  <BackdropSwatch backdrop={each} />
                  {each.name}
                </button>
              ))}
            </div>
            <label>
              Describe your background
              <input value={prompt} maxLength={140} onChange={(event) => setDescribe(event.target.value)} />
            </label>
            <div className="gs-inline">
              <button type="button" onClick={generateBackdrop}>
                {image.made ? "Regenerate background" : "Generate background"}
              </button>
              <PickFile label="Choose a background picture" onFiles={(files) => void uploadBackdrop(files?.[0])}>
                Upload background
              </PickFile>
            </div>
          </StudioSection>

          <StudioSection number={4} title="Text overlay" hint="Select a placeholder, then generate a line or write your own.">
            <div className="gs-four">
              {spots.map((each, index) => (
                <button key={each} type="button" className="gs-placement" aria-pressed={spot === each} onClick={() => patch({ overlay: each })}>
                  <span aria-hidden="true" className={`pos-${index}`} />
                  {each}
                </button>
              ))}
            </div>
            <label>
              Overlay text
              <input value={overlayText} maxLength={55} onChange={(event) => patch({ overlayText: event.target.value })} />
            </label>
            <div className="gs-inline">
              <button type="button" onClick={generateOverlay}>
                Generate overlay
              </button>
              <button type="button" className="gs-link" onClick={() => patch({ overlayText: "", overlay: "None" })}>
                Clear
              </button>
            </div>
          </StudioSection>
        </fieldset>

        <aside aria-label="Image preview" className="gs-proof">
          <div className="gs-line">
            <h2>Image preview</h2>
            <small>Studio</small>
          </div>
          <div className="gs-art">
            {working ? (
              <TwinLoader label={`Making your ads: ${set!.visuals_ready} of ${set!.target_visuals} pictures ready`} className="p-8 text-center" />
            ) : mainPhoto || ready ? (
              art
            ) : (
              <p>Add your main photo to start.</p>
            )}
          </div>
          {ready && visuals.length > 1 && (
            <div role="group" aria-label="Pictures" className="gs-choices">
              {visuals.map((item) => (
                <button key={item.id} type="button" aria-pressed={item.id === picture!.id} aria-label={itemName(item)} onClick={() => setPictureId(item.id)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={pictures[item.version!.asset_id!]} alt="" />
                </button>
              ))}
            </div>
          )}
          <small>
            {backdrop.name} · {ready ? `Version ${ads.sets.length}` : "Image preview"}
          </small>
          <div aria-live="polite" className="grid gap-3 empty:hidden">
            {problem && <StepFailure error={problem} />}
            {!working && set?.status === "failed" && <StepFailure error={{ text: `${set.failure_message ?? "The ads could not be made."} You were not charged.` }} />}
            {!working && set && !set.current && <StepFailure error={{ text: "The plan, photos or fitting changed after your ads were made. Generate them again." }} />}
          </div>
          <div className="gs-actions">
            {canEdit && !working && (
              <button type="button" className={ready ? undefined : "gs-primary"} onClick={() => generate()} disabled={preparing} aria-busy={preparing || undefined}>
                {preparing ? "Preparing…" : ready ? "Regenerate" : "Generate image"}
              </button>
            )}
            {ready && (
              <>
                <button type="button" onClick={download}>
                  Download PNG
                </button>
                <button type="button" className="gs-primary" onClick={() => show("content")}>
                  Continue to content →
                </button>
                <Link href={`/campaigns/${campaign.id}/studio`} className="gs-link col-span-full justify-self-center">
                  Crop or edit pictures
                </Link>
              </>
            )}
          </div>
          <p>{ready ? "Your ad copy is added separately in Content." : "The preview uses your reference photos. AdAura makes the finished picture when you generate it."}</p>
        </aside>
      </div>

      {offer && (
        <AskDialog
          title={visuals.length ? "Generate new images?" : "Generate your images?"}
          description="AdAura makes pictures and texts together from your approved plan and photos. You pay only for pictures that are made."
          fields={affordable.length ? [{ name: "choice", label: "Pictures", options: affordable.map(label) }] : []}
          submit={affordable.length ? "Generate" : "See your credits"}
          pending={running === "make"}
          pendingText="Starting…"
          error={error?.text}
          onSubmit={({ choice }) => (affordable.length ? make(choice) : router.push("/billing"))}
          onClose={() => setOffer(null)}
        >
          {!affordable.length && <PriceNote quote={offer.quotes[0] ?? null} />}
        </AskDialog>
      )}
    </>
  );
}

/** A button that opens the file picker, with the picker itself out of sight. Files can be dropped on it too. */
function PickFile({ label, className, multiple, onFiles, children }: { label: string; className?: string; multiple?: boolean; onFiles: (files: FileList | null) => void; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => input.current?.click()}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          onFiles(event.dataTransfer.files);
        }}
      >
        {children}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        aria-label={label}
        accept={IMAGE_TYPES.join()}
        multiple={multiple}
        onChange={(event) => {
          onFiles(event.target.files);
          event.target.value = "";
        }}
      />
    </>
  );
}
