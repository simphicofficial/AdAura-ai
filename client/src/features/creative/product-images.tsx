"use client";

import Image from "next/image";
import { type ReactNode, useId, useRef, useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { CameraIcon, CheckIcon, UploadIcon, WarningIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { ProductImage } from "@/features/preview/sample";
import { cn } from "@/lib/utils";

const MAX_IMAGES = 5;
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Product images for the campaign (FR-040): up to five checked JPG or PNG files, one marked as the main
 * image. Preview only: added files stay in this browser tab.
 */
export function ProductImages({ initial, canEdit, children }: { initial: ProductImage[]; canEdit: boolean; children?: ReactNode }) {
  const [images, setImages] = useState(initial);
  const [main, setMain] = useState(initial[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();

  function add(files: FileList | null) {
    if (!files) return;
    setError(null);
    const next = [...images];
    for (const file of Array.from(files)) {
      if (next.length >= MAX_IMAGES) {
        setError(`A campaign keeps up to ${MAX_IMAGES} images. Remove one to add another.`);
        break;
      }
      if (!["image/jpeg", "image/png"].includes(file.type)) {
        setError("Use a JPG or PNG image.");
        continue;
      }
      if (file.size > MAX_BYTES) {
        setError(`${file.name} is larger than 10 MB.`);
        continue;
      }
      next.push({ id: `local-${file.name}-${file.size}`, src: URL.createObjectURL(file), name: file.name, status: "ready" });
    }
    setImages(next);
    if (!main && next[0]) setMain(next[0].id);
  }

  function remove(id: string) {
    const next = images.filter((image) => image.id !== id);
    setImages(next);
    if (main === id) setMain(next[0]?.id ?? "");
  }

  const selected = images.find(image => image.id === main);
  return (
    <>
    <Card role="region" aria-labelledby="images-title">
      <CardHeader className="flex flex-wrap items-start gap-3">
        <IconTile icon={CameraIcon} tone="creative" />
        <div className="min-w-0 flex-1 space-y-1">
          <SectionTitle id="images-title">Product images</SectionTitle>
          <p className="text-sm text-muted-foreground">
            {images.length} of {MAX_IMAGES} images. The main image is the one AdAura builds on.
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
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {images.map((image) => {
                const isMain = image.id === main;
                return (
                  <li key={image.id} className={cn("overflow-hidden rounded-2xl bg-muted ring-2", isMain ? "ring-crimson-carrot" : "ring-transparent")}>
                    <div className="relative aspect-[4/5]">
                      <Image src={image.src} alt={image.name} fill sizes="(max-width: 640px) 50vw, 240px" className="object-cover" unoptimized={image.id.startsWith("local-")} />
                      {isMain && (
                        <span className="absolute top-2 left-2 inline-flex h-6 items-center gap-1 rounded-full bg-sun px-2.5 text-xs font-bold">
                          <CheckIcon className="size-3" strokeWidth={2.6} />
                          Main image
                        </span>
                      )}
                    </div>
                    <div className="grid gap-2 bg-card p-3">
                      <p className="truncate text-xs font-semibold" title={image.name}>
                        {image.name}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-sm font-medium">
                          <input
                            type="radio"
                            name="primary_asset_id"
                            value={image.id}
                            checked={isMain}
                            onChange={() => setMain(image.id)}
                            disabled={!canEdit}
                            className="size-4 accent-rusty-spice"
                          />
                          Main
                        </label>
                        {canEdit && (
                          <Button type="button" variant="ghost" size="sm" onClick={() => remove(image.id)} aria-label={`Remove ${image.name}`}>
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}

        {canEdit && images.length < MAX_IMAGES && (
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              add(event.dataTransfer.files);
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
                JPG or PNG · up to 10 MB each · {MAX_IMAGES - images.length} more allowed
              </p>
            </div>
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png"
              multiple
              className="sr-only"
              aria-describedby={hintId}
              aria-label="Choose product images"
              onChange={(event) => {
                add(event.target.files);
                event.target.value = "";
              }}
            />
            <Button type="button" variant="outline" onClick={() => input.current?.click()}>
              Choose images
            </Button>
          </div>
        )}

        <p className="flex items-start gap-2.5 rounded-xl bg-sun-soft px-3.5 py-3 text-sm">
          <WarningIcon className="mt-0.5 size-4 shrink-0" />
          Use a clear product photo or flat lay. Fabric, shape, colour and embroidery should be easy to see. AdAura keeps every original
          you add and never changes it.
        </p>
      </CardContent>
    </Card>
    <div className="grid min-w-0 gap-5">
      {selected && (
        <section className="grid gap-4 rounded-[20px] bg-linear-to-br from-seashell to-card p-5 shadow-card" aria-label="Image preview">
          <h2 className="text-xl font-semibold tracking-tight">Image preview</h2>
          <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-white">
            <Image src={selected.src} alt={selected.name} fill sizes="(min-width:1171px) 340px, 75vw" className="object-contain" unoptimized />
          </div>
          <p aria-live="polite" className="truncate text-sm text-muted-foreground">{selected.name}</p>
        </section>
      )}
      {children}
    </div>
    </>
  );
}
