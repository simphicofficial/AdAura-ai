"use client";

import { WandSparkles } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { FormField } from "@/components/app/form";
import { SectionTitle } from "@/components/app/page";
import { ArrowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { SetQuoteOut } from "@/features/shared/api-types";
import { cn } from "@/lib/utils";
import { makeAds } from "./ad-actions";
import { capital, tones } from "./ad-words";
import { credits, PriceNote } from "./price";
import { StepFailure } from "./step-rail";
import { useCommand } from "./use-command";

const MAX_TONES = 2;

/** Something a set is made from that is not there yet, and where to add it. */
export type Missing = { label: string; href: string };

/** What a set is made of (FR-050, FR-051): how many pictures, the tones of the texts and an optional background. */
function AdsForm({ campaignId, revision, quotes, done }: { campaignId: string; revision: number; quotes: SetQuoteOut[]; done?: () => void }) {
  const { run, running, error } = useCommand();
  const [count, setCount] = useState(() => quotes.findLast((quote) => quote.affordable && quote.target_visuals <= 4)?.target_visuals ?? 4);
  const [picked, setPicked] = useState<string[]>([]);
  const [scene, setScene] = useState("");
  const quote = quotes.find((each) => each.target_visuals === count) ?? null;
  const problem = error?.code === "invalid_request" ? { ...error, text: "Describe the background in up to 200 characters, without links." } : error;

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (!quote) return;
        const wanted = { visuals: count, tones: picked, scene: scene.trim(), token: quote.quote_token, revision };
        run("make", wanted, (key) => makeAds(key, campaignId, wanted), done);
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Pictures</legend>
        <div className="grid grid-cols-3 gap-2">
          {[3, 4, 5].map((target) => {
            const price = quotes.find((each) => each.target_visuals === target);
            return (
              <label
                key={target}
                className="relative grid cursor-pointer justify-items-center gap-0.5 rounded-[14px] bg-card p-3 text-sm shadow-[0_0_0_1px_var(--border)] has-checked:bg-seashell has-checked:shadow-[0_0_0_1.75px_var(--crimson-carrot)] has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-foreground"
              >
                <input type="radio" name="target" value={target} checked={count === target} onChange={() => setCount(target)} className="absolute inset-0 cursor-pointer appearance-none opacity-0" />
                <span className="font-semibold">{target} pictures</span>
                {price && <span className="text-[13px] text-muted-foreground">{credits(price.credits)}</span>}
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Three texts are included. AdAura mixes lifestyle, studio and promotional pictures.</p>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">
          Tone of the texts <span className="font-normal text-muted-foreground">(optional, up to {MAX_TONES})</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {tones.map((tone) => {
            const on = picked.includes(tone);
            return (
              <button
                key={tone}
                type="button"
                aria-pressed={on}
                disabled={!on && picked.length >= MAX_TONES}
                onClick={() => setPicked(on ? picked.filter((each) => each !== tone) : [...picked, tone])}
                className={cn("min-h-9 rounded-full border px-4 text-sm font-medium disabled:opacity-45", on ? "border-onyx bg-onyx text-white" : "bg-card hover:bg-seashell")}
              >
                {capital(tone)}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">With none, the texts use the tone of your plan.</p>
      </fieldset>
      <FormField label="Background for lifestyle pictures" htmlFor="scene" optional>
        <Input id="scene" value={scene} onChange={(event) => setScene(event.target.value)} maxLength={200} placeholder="A sunlit courtyard with carved arches" />
      </FormField>
      <div aria-live="polite" className="empty:hidden">
        {problem && <StepFailure error={problem} />}
      </div>
      <div className="grid gap-2">
        <Button type="submit" disabled={!quote?.affordable} loading={running !== null} loadingText="Starting…">
          <WandSparkles />
          {quote ? `Make ads for ${credits(quote.credits)}` : "Make ads"}
        </Button>
        <p className="text-[13px] text-muted-foreground">{quote?.affordable ? "You pay only for pictures that are made." : <PriceNote quote={quote} />}</p>
      </div>
    </form>
  );
}

type Props = { campaignId: string; revision: number; quotes: SetQuoteOut[]; missing: Missing[]; canEdit: boolean };

/** The step before the first set, or after one that delivered nothing. */
export function FirstAds({ missing, canEdit, notice, ...form }: Props & { notice?: ReactNode }) {
  return (
    <section aria-labelledby="new-ads-title" className="campaign-panel mx-auto grid max-w-2xl gap-6">
      <div className="space-y-1">
        <SectionTitle id="new-ads-title">Make your ads</SectionTitle>
        <p className="text-sm text-muted-foreground">AdAura makes pictures and texts together, from your approved plan and photos.</p>
      </div>
      {notice}
      {missing.length > 0 ? (
        <div className="grid gap-3">
          <p className="text-sm">First add what the pictures are made from:</p>
          <ul className="grid gap-2">
            {missing.map(({ label, href }) => (
              <li key={href}>
                <Button asChild variant="outline" className="w-full justify-between">
                  <Link href={href}>
                    {label}
                    <ArrowIcon />
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : canEdit ? (
        <AdsForm {...form} />
      ) : (
        <p className="text-sm text-muted-foreground">An Owner or Editor can make the ads.</p>
      )}
    </section>
  );
}

/** Another set beside the ones there are. The earlier pictures and texts stay. */
export function MoreAds({ trigger, missing, canEdit, ...form }: Props & { trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!canEdit || missing.length > 0) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Make more ads</DialogTitle>
          <DialogDescription>A new set of pictures and texts. The ones you have stay.</DialogDescription>
        </DialogHeader>
        <AdsForm {...form} done={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
