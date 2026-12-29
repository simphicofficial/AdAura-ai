"use client";

import { RefreshCw, WandSparkles } from "lucide-react";
import Image from "next/image";
import { type FormEvent, type ReactNode, useState } from "react";
import { ChoiceGroup, FormField } from "@/components/app/form";
import { CropIcon, HistoryIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ItemOut, QuoteOut } from "@/features/shared/api-types";
import { cn } from "@/lib/utils";
import { addPictureText, cropPicture, editWithWords, makeAgain } from "./ad-actions";
import { itemName } from "./ad-words";
import { HistorySheet } from "./history-sheet";
import type { ItemQuotes } from "./load-ads";
import { credits, PriceNote } from "./price";
import { dropNote } from "./review-notes";
import { StepFailure } from "./step-rail";
import { type CommandError, useCommand } from "./use-command";

/** Changes to one picture (FR-059 to FR-066). Every change makes a new version, and the one on the screen stays until it is ready. */
export function PictureTools({
  campaignId,
  setId,
  item,
  src,
  quotes,
  canEdit,
  approvalNote,
}: {
  campaignId: string;
  setId: string;
  item: ItemOut & { version: NonNullable<ItemOut["version"]> };
  src: string | undefined;
  quotes: ItemQuotes;
  canEdit: boolean;
  /** Said in each form when this picture is part of an approved ad. */
  approvalNote: string | null;
}) {
  const at = { campaignId, setId, itemId: item.id, version: item.version.number };
  const dropped = dropNote(item);
  const history = (
    <HistorySheet
      {...{ campaignId, setId, item, canEdit, approvalNote }}
      trigger={
        <Button variant="outline" size="icon" aria-label={`History of ${itemName(item)}`}>
          <HistoryIcon />
        </Button>
      }
    />
  );
  if (!canEdit) return <div>{history}</div>;
  const edit = quotes["creative.item_edit"];
  const again = quotes["creative.item_regenerate"];
  const same = edit && again && edit.credits === again.credits;
  return (
    <div className="grid gap-2.5">
      <div className="flex flex-wrap gap-2">
        <Tool icon={<WandSparkles />} label="Edit with words" title={`Edit ${itemName(item).toLowerCase()} with words`} description="Say what to change. The product itself stays the same." notes={[dropped, approvalNote]} quote={edit} action="Edit" send={(form, key, quote) => editWithWords(key, at, value(form, "instruction"), quote!.rate_version)}>
          <FormField label="What should change?" htmlFor="instruction">
            <Textarea id="instruction" name="instruction" rows={3} minLength={3} maxLength={300} required placeholder="Make the background softer and brighter" />
          </FormField>
        </Tool>
        <Crop {...{ item, src, at, approvalNote }} />
        <AddText {...{ item, at, approvalNote }} />
        <Tool icon={<RefreshCw />} label="Try again" title={`Make ${itemName(item).toLowerCase()} again`} description="A new picture from the same plan and photos." notes={[dropped, approvalNote]} quote={again} action="Make it" send={(_, key, quote) => makeAgain(key, at, quote!.rate_version)} />
        {history}
      </div>
      <p className="text-[13px] text-muted-foreground">
        {same ? `Editing with words or trying again costs ${credits(edit.credits)}. ` : edit && again ? `Editing with words costs ${credits(edit.credits)}, trying again ${credits(again.credits)}. ` : ""}
        Cropping and adding text are free.
      </p>
    </div>
  );
}

const value = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

const words: Record<string, string> = {
  invalid_instruction: "Describe the change in 3 to 300 characters, without links.",
  nothing_to_change: "The picture already looks like that.",
  invalid_overlay: "Use up to 40 characters without links, and a discount from 1 to 90 percent.",
};

/** One change as a dialog. With a `quote` its price is on the button; without one the change is free. */
function Tool({
  icon,
  label,
  title,
  description,
  notes,
  quote,
  action,
  opened,
  send,
  children,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  description: string;
  notes: (string | null)[];
  quote?: QuoteOut | null;
  action: string;
  opened?: () => void;
  send: (form: FormData, key: string, quote: QuoteOut | null | undefined) => ReturnType<typeof makeAgain>;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { run, running, error, clear } = useCommand();
  const paid = quote !== undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (paid && !quote) return;
    const form = new FormData(event.currentTarget);
    run(label, [...form.entries()], (key) => send(form, key, quote), () => setOpen(false));
  }
  const problem: CommandError | null = error && { ...error, text: words[error.code ?? ""] ?? error.text };

  return (
    <Dialog open={open} onOpenChange={(next) => (clear(), next && opened?.(), setOpen(next))}>
      <DialogTrigger asChild>
        <Button variant="outline">
          {icon}
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          {notes.some(Boolean) && <p className="rounded-xl bg-seashell p-3.5 text-sm">{notes.filter(Boolean).join(" ")}</p>}
          <div aria-live="polite" className="empty:hidden">
            {problem && <StepFailure error={problem} />}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={paid && !quote?.affordable} loading={running !== null} loadingText="Starting…">
              {quote ? `${action} for ${credits(quote.credits)}` : action}
            </Button>
          </DialogFooter>
          <p className="text-[13px] text-muted-foreground">{!paid ? "Free. The version you have stays in the history." : quote?.affordable ? "Charged only when the new version is ready." : <PriceNote quote={quote} />}</p>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type ItemAt = Parameters<typeof makeAgain>[1];

/** Facebook Feed takes a tall or a square picture. The square one keeps the part the member picks. */
function Crop({ item, src, at, approvalNote }: { item: ItemOut & { version: NonNullable<ItemOut["version"]> }; src: string | undefined; at: ItemAt; approvalNote: string | null }) {
  const { version } = item;
  const square = version.aspect === "1:1";
  const other = square ? "4:5" : "1:1";
  const [aspect, setAspect] = useState(other);
  const [part, setPart] = useState("0.5");
  return (
    <Tool icon={<CropIcon />} label="Crop" title={`Crop ${itemName(item).toLowerCase()}`} description="Choose the shape Facebook Feed shows." notes={[approvalNote]} action="Crop" opened={() => setAspect(other)} send={(_, key) => cropPicture(key, at, { aspect, x: 0.5, y: aspect === "1:1" ? Number(part) : 0.5 })}>
      <div className="grid grid-cols-[minmax(0,1fr)_120px] items-start gap-4">
        <div className="grid gap-4">
          <ChoiceGroup legend="Shape" name="aspect" value={aspect} onValueChange={setAspect} options={[{ value: "4:5", label: "Tall" }, { value: "1:1", label: "Square" }]} />
          {aspect === "1:1" && <ChoiceGroup legend="Part to keep" name="part" value={part} onValueChange={setPart} options={[{ value: "0", label: "Top" }, { value: "0.5", label: "Middle" }, { value: "1", label: "Bottom" }]} />}
        </div>
        {/* Only a tall picture can show what a square crop keeps; the full height is not here once it is cropped. */}
        {src && !square && (
          <span className={cn("relative block overflow-hidden rounded-xl bg-bright-snow", aspect === "1:1" ? "aspect-square" : "aspect-[4/5]")}>
            <Image src={src} alt="How the crop will look" fill unoptimized className="object-cover" style={{ objectPosition: `50% ${Number(part) * 100}%` }} />
          </span>
        )}
      </div>
    </Tool>
  );
}

const kinds = [
  { value: "discount", label: "Discount", description: "Top right" },
  { value: "limited_offer", label: "Limited offer", description: "Top left" },
  { value: "cta", label: "Call to action", description: "Near the bottom" },
];

/** One text of each kind can be on a picture; adding the same kind again replaces it. */
function AddText({ item, at, approvalNote }: { item: ItemOut; at: ItemAt; approvalNote: string | null }) {
  const [kind, setKind] = useState("discount");
  const there = item.version?.overlays.find((overlay) => overlay.kind === kind || overlay.kind === "message");
  return (
    <Tool
      icon={<span aria-hidden="true" className="text-base leading-none font-semibold">T</span>}
      label="Add text"
      title={`Add text to ${itemName(item).toLowerCase()}`}
      description="AdAura places it near the edge of the picture."
      notes={[there ? `This replaces “${there.text}”.` : null, approvalNote]}
      action="Add text"
      send={(form, key) => addPictureText(key, at, { kind, percent: kind === "discount" ? Number(value(form, "percent")) : null, text: kind === "discount" ? null : value(form, "words") || null })}
    >
      <ChoiceGroup legend="Kind of text" name="kind" value={kind} onValueChange={setKind} options={kinds} />
      {kind === "discount" ? (
        <FormField label="Discount in percent" htmlFor="percent" hint="Use a discount you really offer. It shows as “20% OFF”.">
          <Input id="percent" name="percent" type="number" inputMode="numeric" min={1} max={90} required placeholder="20" />
        </FormField>
      ) : (
        <FormField label="Your own words" htmlFor="words" optional hint={kind === "cta" ? "Without them, the usual button text of this campaign is used." : "Without them, it says that the offer is limited."}>
          <Input id="words" name="words" maxLength={40} />
        </FormField>
      )}
    </Tool>
  );
}
