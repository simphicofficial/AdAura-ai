"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useRef, useState, useTransition } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { CameraIcon, CheckIcon, UploadIcon, WarningIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { StepFooter } from "./creative-steps";
import { saveProductImages } from "./image-actions";
import type { SavedImages } from "./load-product-images";
import { useHydrated } from "@/hooks/use-hydrated";
import { counts, IMAGE_TYPES, type ScreenImage, useImageUploads } from "./use-image-uploads";

const WORKING = { uploading: "Uploading", checking: "Checking" } as const;

/**
 * Product images for the campaign (FR-040): up to five checked JPG or PNG files, one marked as
 * the main image. Uploads start at once; the list is saved with "Save images and continue".
 * `children` is the panel beside the images.
 */
export function ProductImages({
  campaignId,
  saved,
  back,
  nextHref,
  children,
}: {
  campaignId: string;
  saved: SavedImages;
  back: { href: string; label: string };
  nextHref: string;
  children: ReactNode;
}) {
  const { canEdit, maxImages } = saved;
  const { images, error, add, remove, retry } = useImageUploads(saved.images, maxImages);
  const [chosenMain, setChosenMain] = useState(saved.mainId);
  const [saveError, setSaveError] = useState<string | null>(null);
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
      ? "Add at least one image to continue."
      : held.some((image) => image.status === "failed")
        ? "Try the failed upload again, or remove it."
        : waiting
          ? "Your images are being checked."
          : undefined;

  function save() {
    setSaveError(null);
    startSaving(async () => {
      const result = await saveProductImages(campaignId, { assetIds, mainId: main!.assetId!, revision: saved.revision }).catch(() => null);
      if (result?.status === "saved") router.push(nextHref);
      else setSaveError(result?.message ?? "The images could not be saved. Try again.");
    });
  }

  return (
    <>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Card role="region" aria-labelledby="images-title">
          <CardHeader className="flex flex-wrap items-start gap-3">
            <IconTile icon={CameraIcon} tone="creative" />
            <div className="min-w-0 flex-1 space-y-1">
              <SectionTitle id="images-title">Product images</SectionTitle>
              <p className="text-sm text-muted-foreground">
                <span>
                  {held.length} of {maxImages} images
                </span>
                . The main image is the one AdAura builds on.
              </p>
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

            {images.length > 0 && (
              <fieldset>
                <legend className="sr-only">Main image</legend>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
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
              </fieldset>
            )}
            {!canEdit && images.length === 0 && <p className="text-sm text-muted-foreground">No product images yet.</p>}
            {canEdit && held.length < maxImages && <DropZone free={maxImages - held.length} onFiles={add} />}

            <p className="flex items-start gap-2.5 rounded-xl bg-sun-soft px-3.5 py-3 text-sm">
              <WarningIcon className="mt-0.5 size-4 shrink-0" />
              Use a clear product photo or flat lay, at least 600 pixels on its shortest side. Fabric, shape, colour and embroidery should be
              easy to see. AdAura keeps every original you add and never changes it.
            </p>
          </CardContent>
        </Card>
        {children}
      </div>
      {/* Beside the button that failed: the top of the card may be off the screen. */}
      <div aria-live="polite" className="mt-6 empty:hidden">
        {saveError && (
          <FormMessage tone="error" role="alert">
            {saveError}
          </FormMessage>
        )}
      </div>
      <StepFooter
        back={back}
        next={{
          href: nextHref,
          label: unsaved ? "Save images and continue" : "Continue",
          disabled: unsaved && (held.length === 0 || waiting),
          hint,
          onSave: unsaved ? save : undefined,
          saving,
        }}
      />
    </>
  );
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
  const [noPicture, setNoPicture] = useState(false);
  const working = image.status === "uploading" || image.status === "checking" ? WORKING[image.status] : null;
  const stopped = image.status === "failed" || image.status === "rejected";
  return (
    <li className={cn("flex flex-col overflow-hidden rounded-2xl bg-card ring-2", stopped ? "ring-danger/50" : isMain ? "ring-foreground" : "ring-transparent")}>
      <div className="relative aspect-[4/5] bg-muted">
        {image.src && !noPicture ? (
          // The link is private and short-lived, so Next.js must not fetch or cache it.
          <Image
            src={image.src}
            alt={image.name}
            fill
            unoptimized
            onError={() => setNoPicture(true)}
            className={cn("object-cover", image.status !== "ready" && "opacity-50")}
          />
        ) : (
          <p className="grid h-full place-items-center p-4 text-center text-sm text-muted-foreground">
            {image.status === "ready" ? "This image is not available. Reload to try again." : "No preview"}
          </p>
        )}
        {isMain && !stopped && (
          <span className="absolute top-2 left-2 inline-flex h-6 items-center gap-1 rounded-full bg-sun px-2.5 text-xs font-bold">
            <CheckIcon className="size-3" strokeWidth={2.6} />
            Main image
          </span>
        )}
        {working && (
          <span role="status" className="absolute inset-x-0 bottom-3 mx-auto flex h-8 w-fit items-center gap-2 rounded-full bg-card px-3 text-xs font-bold shadow-sm">
            <Spinner className="size-3.5" aria-hidden="true" />
            {working}
          </span>
        )}
      </div>
      <div className="grid gap-2 p-3">
        <p className="truncate text-xs font-semibold" title={image.name}>
          {image.name}
        </p>
        {image.message && <p className="text-xs font-medium text-danger">{image.message}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {image.status === "failed" ? (
            <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={!canEdit} aria-label={`Try ${image.name} again`}>
              Try again
            </Button>
          ) : (
            image.status !== "rejected" && (
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="radio"
                  name="primary_asset_id"
                  value={image.key}
                  checked={isMain}
                  onChange={onMain}
                  disabled={!canEdit}
                  aria-label={`Make ${image.name} the main image`}
                  className="size-4 accent-foreground"
                />
                Main
              </label>
            )
          )}
          {canEdit && (
            <Button type="button" variant="ghost" size="sm" className="-mx-2 px-2" onClick={onRemove} aria-label={`Remove ${image.name}`}>
              Remove
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

function DropZone({ free, onFiles }: { free: number; onFiles: (files: FileList | null) => void }) {
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ready = useHydrated();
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
        onFiles(event.dataTransfer.files);
      }}
      className={cn(
        "grid place-items-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center transition-colors",
        dragging ? "border-foreground bg-sun-soft" : "border-foreground/20 bg-muted/40",
      )}
    >
      <span className="grid size-12 place-items-center rounded-2xl bg-sun" aria-hidden="true">
        <UploadIcon className="size-6" />
      </span>
      <div className="space-y-1">
        <p className="font-bold">Drop product photos here</p>
        <p id={hintId} className="text-sm text-muted-foreground">
          JPG or PNG · up to 10 MB each · {free} more allowed
        </p>
      </div>
      <input
        ref={input}
        type="file"
        disabled={!ready}
        accept={IMAGE_TYPES.join()}
        multiple
        className="sr-only"
        aria-describedby={hintId}
        aria-label="Choose product images"
        onChange={(event) => {
          onFiles(event.target.files);
          event.target.value = "";
        }}
      />
      <Button type="button" variant="outline" disabled={!ready} onClick={() => input.current?.click()}>
        Choose images
      </Button>
    </div>
  );
}
