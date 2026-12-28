"use client";

import { useOrganization } from "@clerk/nextjs";
import Image from "next/image";
import type { AdTextOut } from "@/features/shared/api-types";
import { ctaLabels, script } from "./ad-words";

/** How the ad will look in Facebook Feed, the only placement AdAura sends. The name is the business's own unless given. */
export function FeedPreview({ business, src, square, copy }: { business?: string; src: string | null | undefined; square?: boolean; copy: Omit<AdTextOut, "tone"> | null }) {
  const { organization } = useOrganization();
  const name = business ?? organization?.name ?? "Your business";
  const written = copy ? script(copy.language) : {};
  return (
    <figure className="mx-auto w-full max-w-[480px] overflow-hidden rounded-2xl border bg-white text-[#1c1e21] shadow-sm" aria-label="Facebook Feed preview">
      <div className="flex items-center gap-2.5 p-3">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground text-xs font-bold text-background">
          {name.split(/\s+/).slice(0, 2).map((word) => word.charAt(0)).join("").toUpperCase()}
        </span>
        <div className="min-w-0 text-sm leading-tight">
          <p className="truncate font-bold">{name}</p>
          <p className="text-xs text-[#65676b]">Sponsored</p>
        </div>
      </div>
      <p className="px-3 pb-2 text-sm whitespace-pre-line" {...written}>
        {copy ? [copy.primary_text, copy.hashtags.join(" ")].filter(Boolean).join("\n") : "Your text shows here."}
      </p>
      <div className={square ? "relative aspect-square bg-muted" : "relative aspect-[4/5] bg-muted"}>{src && <Image src={src} alt="Ad picture" fill unoptimized className="object-cover" />}</div>
      {copy && (
        <div className="flex items-center justify-between gap-3 bg-bright-snow p-3">
          <div className="min-w-0 flex-1 text-sm" {...written}>
            <p className="font-bold">{copy.headline}</p>
            <p className="text-xs text-[#65676b]">{copy.description}</p>
          </div>
          <span className="shrink-0 rounded-md border bg-white px-3 py-2 text-sm font-bold">{ctaLabels[copy.cta] ?? copy.cta}</span>
        </div>
      )}
      <figcaption className="sr-only">Preview only. Meta decides the final layout.</figcaption>
    </figure>
  );
}
