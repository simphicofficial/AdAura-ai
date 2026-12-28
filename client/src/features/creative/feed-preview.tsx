import Image from "next/image";
import { copyVariants, visuals } from "@/features/preview/sample";

/** How the approved ad will look in Facebook Feed (the only placement AdAura sends). */
export function FeedPreview() {
  const visual = visuals[0];
  const copy = copyVariants[0];
  return (
    <figure className="mx-auto w-full max-w-[480px] overflow-hidden rounded-2xl border bg-white text-[#1c1e21] shadow-sm" aria-label="Facebook Feed preview">
      <div className="flex items-center gap-2.5 p-3">
        <span className="grid size-9 place-items-center rounded-full bg-foreground text-xs font-bold text-background">ZO</span>
        <div className="text-sm leading-tight">
          <p className="font-bold">Zariya Official</p>
          <p className="text-xs text-[#65676b]">Sponsored</p>
        </div>
      </div>
      <p className="px-3 pb-2 text-sm">{copy.primary}</p>
      <div className="relative aspect-[4/5] bg-muted">{visual.src && <Image src={visual.src} alt="Ad image" fill sizes="480px" className="object-cover" />}</div>
      <div className="flex items-center justify-between gap-3 bg-bright-snow p-3">
        <div className="min-w-0 text-sm">
          <p className="text-xs text-[#65676b] uppercase">zariya.pk</p>
          <p className="truncate font-bold">{copy.headline}</p>
          <p className="truncate text-xs text-[#65676b]">{copy.description}</p>
        </div>
        <span className="shrink-0 rounded-md border bg-white px-3 py-2 text-sm font-bold">{copy.cta}</span>
      </div>
      <figcaption className="sr-only">Preview only. Meta decides the final layout.</figcaption>
    </figure>
  );
}
