"use client";

import Link from "next/link";
import Image from "next/image";
import { type ReactNode, useId, useRef, useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { CameraIcon, UploadIcon } from "@/components/icons";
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
export function ProductImages({ initial, canEdit, children, nextHref, modelLed }: { nextHref: string; modelLed: boolean; initial: ProductImage[]; canEdit: boolean; children?: ReactNode }) {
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
    <div className="grid gap-5">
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

        <fieldset>
          <legend className="sr-only">Main image</legend>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-5">
            {images.map((image,index) => (
              <li key={image.id}>
                <label className="relative block aspect-[4/5] cursor-pointer rounded-[14px] border p-1 has-checked:border-crimson-carrot has-focus-visible:ring-2">
                  <input type="radio" className="sr-only" name="primary_asset_id" value={image.id} checked={image.id===main}
                    onChange={() => setMain(image.id)} disabled={!canEdit} />
                  <span className="relative block size-full overflow-hidden rounded-[10px]">
                    <Image src={image.src} alt={image.name} fill sizes="148px" className="object-cover" unoptimized />
                  </span>
                  <span className={cn("absolute bottom-2 left-2 rounded-full px-2 py-1 text-xs font-semibold text-white", image.id===main ? "bg-rusty-spice" : "bg-onyx/75")}>
                    {image.id===main ? "Main" : String(index+1).padStart(2,"0")}
                  </span>
                </label>
              </li>
            ))}
        {canEdit && images.length < MAX_IMAGES && (
          <li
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
              "relative grid place-content-center place-items-center gap-2 rounded-2xl border border-dashed border-accent-line bg-seashell/40 text-rusty-spice aspect-[4/5] text-center transition-colors",
              dragging ? "border-foreground bg-sun-soft" : "border-foreground/20 bg-muted/40",
            )}
          >
            <span className="grid size-8 place-items-center mb-6" aria-hidden="true">
              <UploadIcon className="size-6" />
            </span>
            <div className="sr-only">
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
            <Button type="button" variant="ghost" className="absolute inset-0 size-full text-rusty-spice" style={{height:"100%",padding:"44px 0 0"}} onClick={() => input.current?.click()}>
              Add photos
            </Button>
          </li>
        )}

          </ul>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted-foreground">
          <span>{images.length} of {MAX_IMAGES} photos · JPG or PNG up to 10 MB each</span>
          {canEdit && selected && <button className="font-medium text-rusty-spice" onClick={() => remove(main)}>Remove main</button>}
        </div>
      </CardContent>
    </Card>
    {selected && children}
    </div>
    <div className="grid min-w-0 gap-5 xl:sticky xl:top-6">
      {selected && (
        <section className="grid gap-4 rounded-[20px] bg-linear-to-br from-seashell to-card p-5 shadow-card" aria-label="Image preview">
          <div className="flex items-center justify-between"><h2 className="text-xl font-semibold tracking-tight">Image preview</h2><span className="text-xs font-semibold text-rusty-spice">MAIN</span></div>
          <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-white">
            <Image src={selected.src} alt={selected.name} fill sizes="(min-width:1171px) 340px, 75vw" className="object-contain" unoptimized />
          </div>
          <p aria-live="polite" className="truncate text-sm text-muted-foreground">{selected.name}</p>
          <Button asChild><Link href={nextHref}>{modelLed ? "Choose a model" : "Open studio"} →</Link></Button>
        </section>
      )}
    </div>
    </>
  );
}
