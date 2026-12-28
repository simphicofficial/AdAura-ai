"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { ArrowIcon, CameraIcon, CheckIcon, UploadIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import { StepRail } from "./step-rail";
import { saveProductImages } from "./image-actions";
import type { SavedImages } from "./load-product-images";
import { counts, IMAGE_TYPES, type ScreenImage, useImageUploads } from "./use-image-uploads";

const WORKING = { uploading: "Uploading", checking: "Checking" } as const;

/**
 * Product images for the campaign (FR-040): up to five checked JPG or PNG files, one marked as the
 * main image. Uploads start at once; the list is saved with "Save images and continue".
 */
export function ProductImages({
  campaignId,
  saved,
  canEdit,
  modelLed,
  hasAds,
  nextHref,
}: {
  campaignId: string;
  saved: SavedImages;
  canEdit: boolean;
  modelLed: boolean;
  /** Ads were made from the saved photos; other photos set them aside. */
  hasAds: boolean;
  nextHref: string;
}) {
  const { maxImages } = saved;
  const { images, error, add, remove, retry } = useImageUploads(saved.images, maxImages);
  const [chosenMain, setChosenMain] = useState(saved.mainId);
  const [saveError, setSaveError] = useState<{ text: string; stale: boolean } | null>(null);
  const [saving, startSaving] = useTransition();
  const router = useRouter();

  const held = images.filter(counts);
  const ready = held.filter((image) => image.status === "ready");
  // The member's choice while it is still there, otherwise the first image.
  const main = held.find((image) => image.key === chosenMain) ?? held[0];
  const assetIds = ready.map((image) => image.assetId!);
  const changed = assetIds.join() !== saved.images.map((image) => image.id).join() || (main?.assetId ?? "") !== saved.mainId;
  const waiting = held.some((image) => image.status !== "ready");
  const unsaved = canEdit && (held.length === 0 || waiting || changed);
  const hint = !canEdit
    ? undefined
    : held.length === 0
      ? "Add at least one photo to continue."
      : held.some((image) => image.status === "failed")
        ? "Try the failed upload again, or remove it."
        : waiting
          ? "Your photos are being checked."
          : hasAds && changed
            ? "Saving other photos sets the current ads aside, and withdraws an approval of them."
            : undefined;

  function save() {
    setSaveError(null);
    startSaving(async () => {
      const result = await saveProductImages(campaignId, { assetIds, mainId: main!.assetId!, revision: saved.revision }).catch(() => null);
      if (result?.status === "saved") router.push(nextHref);
      else setSaveError({ text: result?.message ?? "The images could not be saved. Try again.", stale: result?.code === "stale_revision" });
    });
  }

  return (
    <>
      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
          <Card role="region" aria-labelledby="images-title">
            <CardHeader className="flex flex-wrap items-start gap-3">
              <IconTile icon={CameraIcon} tone="creative" />
              <div className="min-w-0 flex-1 space-y-1">
                <SectionTitle id="images-title">Product images</SectionTitle>
                <p className="text-sm text-muted-foreground">The main photo is the one AdAura builds your ad from.</p>
              </div>
            </CardHeader>
            <CardContent className="grid gap-5">
              <div aria-live="polite" className="empty:hidden">
                {error && (
                  <FormMessage tone="error" role="alert">
                    {error}
                  </FormMessage>
                )}
              </div>
              {!canEdit && images.length === 0 && <p className="text-sm text-muted-foreground">No product images yet.</p>}
              <fieldset className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3 lg:grid-cols-4">
                <legend className="sr-only">Main image</legend>
                <ul className="contents">
                  {images.map((image) => (
                    <ImageTile
                      key={image.key}
                      image={image}
                      isMain={image === main}
                      canEdit={canEdit && !saving}
                      onMain={() => setChosenMain(image.key)}
                      onRemove={() => remove(image.key)}
                      onRetry={() => retry(image)}
                    />
                  ))}
                </ul>
                {canEdit && held.length < maxImages && <AddTile onFiles={add} disabled={saving} />}
              </fieldset>
              <p className="text-[13px] text-muted-foreground">
                <span>
                  {held.length} of {maxImages} photos
                </span>{" "}
                · JPG or PNG up to 10 MB each, at least 600 pixels on the shortest side
              </p>
            </CardContent>
          </Card>
        <StepRail
          title={modelLed ? "Next, choose a model" : "Next, make your ads"}
          text={
            modelLed
              ? "AdAura fits your main photo onto the model you choose."
              : "This campaign shows the product on its own, so there is no model or fitting. Your ads are made straight from the main photo."
          }
          action={
            unsaved ? (
              <Button className="w-full" onClick={save} disabled={held.length === 0 || waiting} loading={saving} loadingText="Saving…">
                Save images and continue
                <ArrowIcon />
              </Button>
            ) : (
              <Button asChild className="w-full">
                <Link href={nextHref}>
                  Continue
                  <ArrowIcon />
                </Link>
              </Button>
            )
          }
          note={hint}
          error={saveError && { text: saveError.text, stale: saveError.stale }}
        >
          <section aria-labelledby="tips-title" className="campaign-panel">
            <h2 id="tips-title" className="!text-[15px]">
              What makes a good photo
            </h2>
            <ul className="mt-3 grid gap-2.5 text-sm text-muted-foreground">
              {["Whole product in frame", "Even, natural light", "Colour true to life", "Embroidery in focus"].map((tip) => (
                <li key={tip} className="flex items-center gap-2.5">
                  <CheckIcon className="size-4 shrink-0 text-rusty-spice" strokeWidth={2.2} />
                  {tip}
                </li>
              ))}
            </ul>
          </section>
        </StepRail>
      </div>
    </>
  );
}

function Picture({ image, className }: { image: ScreenImage; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!image.src || broken === image.src)
    return (
      <p className="p-4 text-center text-sm text-muted-foreground">
        {image.status === "ready" ? "This photo cannot be shown now. Reload to try again." : "No preview"}
      </p>
    );
  // The link is private and short-lived, so Next.js must not fetch or cache it.
  return <Image src={image.src} alt={image.name} fill unoptimized onError={() => setBroken(image.src)} className={className} />;
}

function ImageTile({
  image,
  isMain,
  canEdit,
  onMain,
  onRemove,
  onRetry,
}: {
  image: ScreenImage;
  isMain: boolean;
  canEdit: boolean;
  onMain: () => void;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const working = image.status === "uploading" || image.status === "checking" ? WORKING[image.status] : null;
  const stopped = image.status === "failed" || image.status === "rejected";
  return (
    <li className="grid min-w-0 gap-2">
      <label
        className={cn(
          "relative block aspect-[4/5] overflow-hidden rounded-[14px] border bg-bright-snow p-1 has-focus-visible:ring-2 has-focus-visible:ring-ring",
          stopped ? "border-danger" : isMain ? "border-crimson-carrot shadow-[0_0_0_1px_var(--crimson-carrot)]" : "border-border",
          canEdit && !stopped && "cursor-pointer",
        )}
      >
        {image.status !== "rejected" && (
          <input
            type="radio"
            className="sr-only"
            name="primary_asset_id"
            value={image.key}
            checked={isMain}
            onChange={onMain}
            disabled={!canEdit}
            aria-label={`Make ${image.name} the main image`}
          />
        )}
        <span className="relative grid size-full place-items-center overflow-hidden rounded-[10px]">
          <Picture image={image} className={cn("object-cover", image.status !== "ready" && "opacity-50")} />
        </span>
        {!stopped && !working && (
          <span
            aria-hidden="true"
            className={cn("absolute bottom-2.5 left-2.5 rounded-full px-2 py-1 text-xs font-semibold text-white", isMain ? "bg-rusty-spice" : "bg-onyx/75")}
          >
            {isMain ? "Main" : canEdit ? "Make main" : "Photo"}
          </span>
        )}
        {working && (
          <span role="status" className="absolute inset-x-0 bottom-2.5 mx-auto flex h-7 w-fit items-center gap-2 rounded-full bg-card px-3 text-xs font-semibold shadow-sm">
            <Spinner className="size-3.5" aria-hidden="true" />
            {working}
          </span>
        )}
      </label>
      {image.message && <p className="text-xs font-medium text-danger">{image.message}</p>}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={image.name}>
          {image.name}
        </span>
        {canEdit && (
          <span className="flex shrink-0 gap-2 text-xs font-medium text-rusty-spice">
            {image.status === "failed" && (
              <button type="button" className="min-h-6 hover:underline" onClick={onRetry} aria-label={`Try ${image.name} again`}>
                Try again
              </button>
            )}
            <button type="button" className="min-h-6 hover:underline" onClick={onRemove} aria-label={`Remove ${image.name}`}>
              Remove
            </button>
          </span>
        )}
      </div>
    </li>
  );
}

function AddTile({ onFiles, disabled }: { onFiles: (files: FileList | null) => void; disabled: boolean }) {
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ready = useHydrated() && !disabled;
  const hintId = useId();
  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (ready) onFiles(event.dataTransfer.files);
      }}
      className={cn("aspect-[4/5] rounded-[14px] border border-dashed transition-colors", dragging ? "border-crimson-carrot bg-seashell" : "border-accent-line bg-seashell/40")}
    >
      <input
        ref={input}
        type="file"
        disabled={!ready}
        accept={IMAGE_TYPES.join()}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose product images"
        onChange={(event) => {
          onFiles(event.target.files);
          event.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={!ready}
        aria-describedby={hintId}
        onClick={() => input.current?.click()}
        className="grid size-full cursor-pointer place-content-center place-items-center gap-2 rounded-[14px] p-3 text-sm font-medium text-rusty-spice disabled:opacity-50"
      >
        <UploadIcon className="size-6" />
        Add photos
        <span id={hintId} className="text-xs font-normal text-muted-foreground">
          or drop them here
        </span>
      </button>
    </div>
  );
}
