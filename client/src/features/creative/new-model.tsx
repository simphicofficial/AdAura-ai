"use client";

import { WandSparkles } from "lucide-react";
import Image from "next/image";
import { type FormEvent, type ReactNode, useState } from "react";
import { FormField, FieldRow } from "@/components/app/form";
import { PlusIcon, UploadIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { QuoteOut } from "@/features/shared/api-types";
import { addPhotoModel, createModel } from "./model-actions";
import { credits, PriceNote } from "./price";
import { StepFailure } from "./step-rail";
import { useCommand } from "./use-command";
import { IMAGE_TYPES, useImageUploads } from "./use-image-uploads";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Describe a model and let AdAura make its picture (FR-042). The price is on the button. */
export function CreateModel({ campaignId, quote }: { campaignId: string; quote: QuoteOut | null }) {
  const [open, setOpen] = useState(false);
  const { run, running, error, clear } = useCommand();
  const ready = quote?.affordable && quote.available >= quote.credits;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote) return;
    const form = new FormData(event.currentTarget);
    const model = { name: text(form, "display_name"), appearance: text(form, "appearance"), pose: text(form, "pose"), direction: text(form, "direction"), rateVersion: quote.rate_version };
    run("create", model, (key) => createModel(key, campaignId, model), () => setOpen(false));
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (clear(), setOpen(next))}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <PlusIcon />
          Create a model
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Create a model</DialogTitle>
            <DialogDescription>Describe who should wear your product. The model belongs to your business and can be used again.</DialogDescription>
          </DialogHeader>
          <div aria-live="polite" className="empty:hidden">
            {error && <StepFailure error={error} />}
          </div>
          <FieldRow>
            <FormField label="Name" htmlFor="display_name">
              <Input id="display_name" name="display_name" placeholder="Areeba" maxLength={80} required />
            </FormField>
            <FormField label="Pose" htmlFor="pose">
              <NativeSelect id="pose" name="pose" defaultValue="standing_front">
                <NativeSelectOption value="standing_front">Standing, front view</NativeSelectOption>
                <NativeSelectOption value="standing_three_quarter">Standing, three-quarter view</NativeSelectOption>
              </NativeSelect>
            </FormField>
          </FieldRow>
          <FormField label="Look" htmlFor="appearance" optional hint="Age range, skin tone and hair.">
            <Input id="appearance" name="appearance" maxLength={120} placeholder="Late twenties, warm brown skin, long dark hair" />
          </FormField>
          <FormField label="Mood and light" htmlFor="direction">
            <Textarea id="direction" name="direction" rows={3} maxLength={500} required placeholder="Calm, elegant expression in soft studio light" />
          </FormField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!ready} loading={running !== null} loadingText="Starting…">
              <WandSparkles />
              {quote ? `Create for ${credits(quote.credits)}` : "Create model"}
            </Button>
          </DialogFooter>
          <p className="text-[13px] text-muted-foreground">{ready ? "Charged only when the picture is ready." : <PriceNote quote={quote} />}</p>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A photo of a real person needs the consent statement the API keeps, confirmed for this photo (D37). */
export function UploadModel({ campaignId, consent, name, trigger }: { campaignId: string; consent: { statement_version: string; text: string } | null; name?: string; trigger?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline">
            <UploadIcon />
            Upload a photo
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>{open && <PhotoForm name={name} campaignId={campaignId} consent={consent} done={() => setOpen(false)} />}</DialogContent>
    </Dialog>
  );
}

function PhotoForm({ campaignId, consent, name, done }: { campaignId: string; name?: string; consent: { statement_version: string; text: string } | null; done: () => void }) {
  const { images, error: fileError, add, remove, retry } = useImageUploads([], 1, "model_photo");
  const { run, running, error } = useCommand();
  const [confirmed, setConfirmed] = useState(false);
  const photo = images[0];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (photo?.status !== "ready" || !photo.assetId || !consent) return;
    const model = { assetId: photo.assetId, name: text(new FormData(event.currentTarget), "display_name"), confirmed, statementVersion: consent.statement_version };
    run("upload", model, (key) => addPhotoModel(key, campaignId, model), done);
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Upload a photo of a model</DialogTitle>
        <DialogDescription>Use a clear, full-length photo. Adding your own photo is free.</DialogDescription>
      </DialogHeader>
      <div aria-live="polite" className="grid gap-2 empty:hidden">
        {(error || fileError) && <StepFailure error={error ?? { text: fileError! }} />}
      </div>
      {photo ? (
        <div className="flex items-center gap-4 rounded-xl border p-3">
          <span className="relative h-24 w-[76px] shrink-0 overflow-hidden rounded-lg bg-bright-snow">
            {photo.src && <Image src={photo.src} alt="" fill unoptimized className="object-cover" />}
          </span>
          <div className="grid min-w-0 gap-1 text-sm">
            <p className="truncate font-medium">{photo.name}</p>
            <p role="status" className={photo.message ? "text-danger" : "flex items-center gap-2 text-muted-foreground"}>
              {(photo.status === "uploading" || photo.status === "checking") && <Spinner className="size-3.5" aria-hidden="true" />}
              {photo.message ?? { uploading: "Uploading", checking: "Checking the photo", ready: "Ready to use", failed: "", rejected: "" }[photo.status]}
            </p>
            <span className="flex gap-3 text-[13px] font-medium text-rusty-spice">
              {photo.status === "failed" && (
                <button type="button" className="min-h-6 hover:underline" onClick={() => retry(photo)}>
                  Try again
                </button>
              )}
              <button type="button" className="min-h-6 hover:underline" onClick={() => remove(photo.key)}>
                Choose another photo
              </button>
            </span>
          </div>
        </div>
      ) : (
        <FormField label="Photo" htmlFor="model_photo" hint="JPG, PNG or WebP, up to 10 MB, at least 600 pixels on the shortest side.">
          <Input id="model_photo" type="file" accept={IMAGE_TYPES.join()} className="h-auto py-2" onChange={(event) => add(event.target.files)} />
        </FormField>
      )}
      <FormField label="Name" htmlFor="photo_name">
        <Input id="photo_name" name="display_name" defaultValue={name} placeholder="Sana" maxLength={80} required />
      </FormField>
      {consent ? (
        <label className="flex items-start gap-3 rounded-xl bg-seashell p-3.5 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-crimson-carrot" />
          <span>{consent.text}</span>
        </label>
      ) : (
        <StepFailure error={{ text: "The consent statement cannot be read right now, so a photo cannot be added. Reload to try again." }} />
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={!confirmed || photo?.status !== "ready" || !consent} loading={running !== null} loadingText="Adding…">
          Add model
        </Button>
      </DialogFooter>
    </form>
  );
}
