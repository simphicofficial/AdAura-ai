"use client";

import Image from "next/image";
import { Send, WandSparkles } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { TwinLoader } from "@/components/brand/twin-loader";
import { ArrowIcon, CheckIcon, PlusIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ItemOut, SetQuoteOut } from "@/features/shared/api-types";
import { FollowWork } from "@/features/shared/follow-jobs";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import { chooseAd, makeMissing, readAds } from "./ad-actions";
import { AdText } from "./ad-text";
import { itemName, languages, pairName, setMark, setWorking } from "./ad-words";
import { FeedPreview } from "./feed-preview";
import type { Ads, ItemQuotes } from "./load-ads";
import { type Missing, MoreAds } from "./new-ads";
import { PictureTools } from "./picture-tools";
import { credits, PriceNote } from "./price";
import { ReviewNotes } from "./review-notes";
import { StepFailure, StepRail } from "./step-rail";
import { useCommand } from "./use-command";

const busy = (item: ItemOut | undefined) => item?.operation?.status === "running";

/** The ads of a campaign (FR-041 to FR-064): look through the pictures and texts, and choose one of each. */
export function AdsBoard({
  campaignId,
  objective,
  revision,
  ads,
  pictures,
  setQuotes,
  itemQuotes,
  missing,
  canEdit,
}: {
  campaignId: string;
  objective: string;
  revision: number;
  ads: Ads & { set: NonNullable<Ads["set"]> };
  pictures: Record<string, string>;
  setQuotes: SetQuoteOut[];
  itemQuotes: ItemQuotes;
  missing: Missing[];
  canEdit: boolean;
}) {
  const { set, sets, selection, chosen } = ads;
  const visuals = set.items.filter((item) => item.kind === "visual");
  const texts = set.items.filter((item) => item.kind === "copy");
  const start = (items: ItemOut[]) => (items.find((item) => item.selected) ?? items.find((item) => item.status === "ready") ?? items[0])?.id;
  const [pictureId, setPictureId] = useState(() => start(visuals));
  const [textId, setTextId] = useState(() => start(texts));
  const picture = visuals.find((item) => item.id === pictureId) ?? visuals[0];
  const text = texts.find((item) => item.id === textId) ?? texts[0];
  const reviewOf = (item: ItemOut) => ads.reviews.find((entry) => entry.item_id === item.id)?.review ?? null;
  const srcOf = (item: ItemOut | null | undefined) => pictures[item?.version?.asset_id ?? ""];
  const editable = canEdit && set.can_edit && set.current && set.status !== "running";
  const mark = setMark(set);
  const approvalNote = selection.approved && picture?.selected ? "This picture is part of the approved ad. A new version withdraws the approval." : null;
  const more = { campaignId, revision, quotes: setQuotes, missing, canEdit };

  return (
    <>
      {setWorking(set) && <FollowWork key={mark} check={() => readAds(campaignId, set.id, mark)} />}
      <SetNotice {...{ campaignId, revision, set, editable: canEdit && set.can_edit }}>
        <MoreAds
          {...more}
          trigger={
            <Button size="sm">
              <WandSparkles />
              Make new ads
            </Button>
          }
        />
      </SetNotice>
      <div className="grid items-start gap-[22px] min-[961px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="campaign-panel grid gap-6">
          <section aria-label="Pictures" className="grid gap-x-[18px] gap-y-6 md:grid-cols-[70px_minmax(0,1fr)]">
            <ul className="flex gap-3 overflow-x-auto p-1 md:-m-1 md:grid md:content-start">
              {visuals.map((item) => (
                <li key={item.id} className="shrink-0">
                  <button
                    type="button"
                    aria-pressed={item.id === picture?.id}
                    aria-label={`${itemName(item)}${item.treatment ? `, ${item.treatment}` : ""}${item.selected ? ", chosen" : ""}${item.status === "failed" ? ", not made" : ""}`}
                    onClick={() => setPictureId(item.id)}
                    className="relative grid h-[86px] w-[70px] place-items-center overflow-hidden rounded-xl bg-bright-snow shadow-[0_0_0_1px_var(--border)] aria-pressed:shadow-[0_0_0_2px_var(--crimson-carrot)]"
                  >
                    {srcOf(item) && <Image src={srcOf(item)!} alt="" fill unoptimized className="object-cover" />}
                    {(item.status === "pending" || busy(item)) && <Spinner className="relative size-4" aria-hidden="true" />}
                    {(item.status === "failed" || item.status === "blocked") && <WarningIcon className="size-5 text-muted-foreground" />}
                    {item.selected && (
                      <span className="absolute right-1 bottom-1 grid size-5 place-items-center rounded-full bg-crimson-carrot text-white">
                        <CheckIcon className="size-3" strokeWidth={3} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
              {editable && (
                <li className="shrink-0">
                  <MoreAds
                    {...more}
                    trigger={
                      <button type="button" aria-label="Make more ads" className="grid h-[86px] w-[70px] place-items-center rounded-xl border border-dashed border-input hover:bg-seashell">
                        <PlusIcon className="size-4" />
                      </button>
                    }
                  />
                </li>
              )}
            </ul>
            {picture && (
              <>
                <div className="grid min-w-0 content-start gap-3">
                  <div className={cn("relative grid place-items-center overflow-hidden rounded-[20px] bg-bright-snow p-6 text-center text-sm text-muted-foreground", picture.version?.aspect === "1:1" ? "aspect-square" : "aspect-[4/5]")}>
                    {srcOf(picture) ? (
                      <Image src={srcOf(picture)!} alt={`${itemName(picture)}, version ${picture.version!.number}`} fill unoptimized className="object-cover" />
                    ) : picture.status === "pending" ? (
                      <TwinLoader label={`Making ${itemName(picture).toLowerCase()}`} />
                    ) : picture.status === "ready" ? (
                      <p>The picture cannot be shown now. Reload to try again.</p>
                    ) : (
                      <p>{picture.failure_message ?? "This picture was not made."} You were not charged for it.</p>
                    )}
                    {busy(picture) && (
                      <p role="status" className="absolute inset-x-3 bottom-3 flex items-center justify-center gap-2 rounded-full bg-white/95 px-4 py-2 font-medium text-foreground shadow-sm">
                        <Spinner className="size-3.5" aria-hidden="true" />
                        Making the new version
                      </p>
                    )}
                  </div>
                  {picture.operation?.status === "failed" && <FormMessage tone="error">{picture.operation.failure_message ?? "The change was not made."} This version stays, and nothing was charged.</FormMessage>}
                  {picture.version && picture.status === "ready" && (
                    <PictureTools key={picture.id} {...{ campaignId, approvalNote }} setId={set.id} item={{ ...picture, version: picture.version }} src={srcOf(picture)} quotes={itemQuotes} canEdit={editable && !busy(picture)} />
                  )}
                </div>
                <div className="grid min-w-0 content-start gap-4 md:col-span-2">
                  <h2 className="text-[19px] font-semibold">
                    {itemName(picture)}
                    {picture.treatment && `, ${picture.treatment}`}
                  </h2>
                  <ReviewNotes key={picture.version?.id} campaignId={campaignId} item={picture} review={reviewOf(picture)} quotes={itemQuotes} canEdit={editable} />
                </div>
              </>
            )}
          </section>
          <section aria-labelledby="ad-text-title" className="grid gap-5 border-t pt-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <SectionTitle id="ad-text-title">Ad text</SectionTitle>
                <p className="text-sm text-muted-foreground">{[languages[set.language] ?? set.language, set.tones.join(" and ")].filter(Boolean).join(", ")}</p>
              </div>
              <Tabs value={text?.id} onValueChange={setTextId}>
                <TabsList aria-label="Texts">
                  {texts.map((item) => (
                    <TabsTrigger key={item.id} value={item.id} aria-controls={`panel-${item.id}`}>
                      {item.selected && <CheckIcon className="text-rusty-spice" strokeWidth={2.4} aria-hidden={false} aria-label="Chosen" />}
                      {itemName(item)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
            {/* Every text stays mounted, so words that are not saved yet survive a look at another text. */}
            {texts.map((item) => (
              <div key={item.id} id={`panel-${item.id}`} role="tabpanel" aria-label={itemName(item)} hidden={item.id !== text?.id}>
                <AdText
                  {...{ campaignId, objective, item }}
                  setId={set.id}
                  quote={itemQuotes["creative.copy_regenerate"]}
                  canEdit={editable && !busy(item)}
                  approvalNote={selection.approved && item.selected ? "This text is part of the approved ad. A new version withdraws the approval." : null}
                  notes={<ReviewNotes key={item.version?.id} campaignId={campaignId} item={item} review={reviewOf(item)} quotes={itemQuotes} canEdit={editable} />}
                />
              </div>
            ))}
          </section>
          {sets.length > 1 && (
            <nav aria-label="All ads" className="flex flex-wrap items-center gap-2 border-t pt-5 text-sm">
              <span className="text-muted-foreground">Sets of ads:</span>
              {sets.map((each, index) => (
                <Link key={each.id} href={`/campaigns/${campaignId}/studio?set=${each.id}`} aria-current={each.id === set.id ? "page" : undefined} className="rounded-full border px-3 py-1.5 font-medium hover:bg-seashell aria-[current]:border-onyx">
                  Set {sets.length - index}, {formatDay(each.created_at)}
                </Link>
              ))}
            </nav>
          )}
        </div>
        <Choice {...{ campaignId, selection, chosen, picture, text, editable }}>
          <FeedPreview src={srcOf(picture)} square={picture?.version?.aspect === "1:1"} copy={text?.version?.copy_text ?? null} />
        </Choice>
      </div>
    </>
  );
}

/** How the set stands, when that needs a word: being made, out of date or with parts missing. */
function SetNotice({ campaignId, revision, set, editable, children }: { campaignId: string; revision: number; set: NonNullable<Ads["set"]>; editable: boolean; children: React.ReactNode }) {
  const { run, running, error } = useCommand();
  const quote = set.retry_quote;
  const left = set.missing_visual_slots.length;
  if (set.status === "running")
    return (
      <p role="status" className="mb-5 flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-4" aria-hidden="true" />
        Making your ads: {set.visuals_ready} of {set.target_visuals} pictures ready. This takes a few minutes, and carries on if you leave this page.
      </p>
    );
  if (!set.current)
    return (
      <FormMessage tone="warning" className="mb-5">
        <p>The plan, photos or fitting changed after these ads were made, so they can no longer be used.</p>
        {children}
      </FormMessage>
    );
  if (!left && !set.missing_copy) return null;
  const what = [left > 0 && `${left} ${left === 1 ? "picture" : "pictures"}`, set.missing_copy && "some texts"].filter(Boolean).join(" and ");
  return (
    <FormMessage tone="warning" className="mb-5">
      <p>AdAura could not make {what}. You were not charged for what is missing.</p>
      {error && <StepFailure error={error} />}
      {editable && quote && (
        <div className="mt-2 grid justify-items-start gap-1">
          <Button size="sm" variant="outline" disabled={!quote.affordable} loading={running !== null} loadingText="Starting…" onClick={() => run("missing", { set: set.id, at: set.revision }, (key) => makeMissing(key, campaignId, set.id, quote.quote_token, revision))}>
            {quote.credits > 0 ? `Try the missing parts again for ${credits(quote.credits)}` : "Try the missing texts again"}
          </Button>
          <PriceNote quote={quote} />
        </div>
      )}
    </FormMessage>
  );
}

/** The panel beside the ads: the pair on the screen, and the button that makes it the ad. */
function Choice({
  campaignId,
  selection,
  chosen,
  picture,
  text,
  editable,
  children,
}: Pick<Ads, "selection" | "chosen"> & { campaignId: string; picture: ItemOut | undefined; text: ItemOut | undefined; editable: boolean; children: React.ReactNode }) {
  const { run, running, error } = useCommand();
  const ready = picture?.version && text?.version && picture.status === "ready" && text.status === "ready";
  const same = Boolean(picture?.selected && text?.selected);
  const now = chosen.picture && chosen.text ? pairName(chosen.picture, chosen.text) : null;
  const choose = () =>
    ready && run("choose", [picture.version!.id, text.version!.id, selection.revision], (key) => chooseAd(key, campaignId, picture.version!.id, text.version!.id, selection.revision));
  const button = (onClick?: () => void) => (
    <Button className="w-full" onClick={onClick} loading={running !== null} loadingText="Saving…">
      <CheckIcon strokeWidth={2.4} />
      Use {pairName(picture!, text!)}
    </Button>
  );

  let line = "Look through the pictures and texts, then choose one of each.";
  let action: React.ReactNode = null;
  if (same) {
    line = selection.approved ? `${now} is approved.` : `${now} is your ad. Send it for approval when it looks right.`;
    action = (
      <Button asChild className="w-full">
        <Link href={`/campaigns/${campaignId}/review`}>
          {selection.approved ? (
            <>
              See the approval
              <ArrowIcon />
            </>
          ) : (
            <>
              <Send aria-hidden="true" />
              Send for approval
            </>
          )}
        </Link>
      </Button>
    );
  } else if (ready) {
    line = now ? `Your ad is ${now} now.` : `You are looking at ${pairName(picture, text)}.`;
    if (editable)
      action = selection.approved ? (
        <ConfirmDialog trigger={button()} title="Change the approved ad?" description="The approval is withdrawn, and the new choice needs its own approval." confirmLabel="Change the ad" onConfirm={choose} />
      ) : (
        button(choose)
      );
  }
  return (
    <StepRail
      title={
        <span className="flex flex-wrap items-center gap-2">
          Your ad so far
          {selection.approved && <Badge variant="success">Approved</Badge>}
        </span>
      }
      text={line}
      action={action}
      error={error}
      note={selection.approved && editable ? "Changing its picture or text withdraws the approval." : null}
    >
      {children}
    </StepRail>
  );
}
