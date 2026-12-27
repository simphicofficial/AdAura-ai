import Image from "next/image";
import { categories, categoryFor } from "@/features/overview/categories";
import { captionFor, htmlLang } from "./wizard-extras";

export type PreviewDraft = {
  brand_name: string;
  fashion_category: string;
  copy_language: string;
  brand_voice: string;
  visual_treatment: string;
  accent_color: string;
};

/** The example photo for each visual treatment, matched to the kind of product the brand sells. */
export function treatmentImages(fashionCategory: string) {
  const { image, position } = categories[categoryFor(fashionCategory)];
  return {
    lifestyle: { src: `/landing/${image}.webp`, position },
    studio: { src: `/landing/${image}-flat.webp`, position: "center" },
    promotional: { src: `/landing/${image}.webp`, position, zoom: true },
  };
}

/** A sample ad that follows the form as it is edited. A fixed example, never a generated or published ad. */
export function BrandPreview({ draft, onEditStyle }: { draft: PreviewDraft; onEditStyle: () => void }) {
  const images = treatmentImages(draft.fashion_category);
  const image = images[draft.visual_treatment as keyof typeof images] ?? images.lifestyle;
  // English stands in until a language we have an example of is chosen.
  const language = captionFor(draft.copy_language, "Elegant & warm") ? draft.copy_language : "english";
  const caption = captionFor(language, draft.brand_voice) ?? captionFor(language, "Elegant & warm");
  const name = draft.brand_name.trim() || "Your brand";
  const accent = /^#[0-9a-f]{6}$/i.test(draft.accent_color) ? draft.accent_color : undefined;

  return (
    <aside aria-label="Sample advertisement" className="rounded-[20px] border border-border bg-[linear-gradient(145deg,var(--seashell),var(--accent-tint)_52%,var(--bright-snow))] p-5 shadow-card @4xl:sticky @4xl:top-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Ad preview</h2>
        <span className="rounded-full bg-white px-3 py-1 text-xs text-rusty-spice">Sample</span>
      </div>
      <article className="mx-auto max-w-md overflow-hidden rounded-2xl border border-border bg-white shadow-card">
        <div className="flex items-center gap-3 p-4 text-sm">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground font-semibold text-white" style={{ background: accent }}>
            {name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold">{name}</p>
            <p className="text-xs text-muted-foreground">Sponsored</p>
          </div>
        </div>
        <div className="relative aspect-square max-h-[38vh] w-full overflow-hidden bg-seashell">
          <Image src={image.src} alt="" fill sizes="(min-width: 1024px) 30vw, 100vw" className={"zoom" in image ? "scale-[1.8] object-cover" : "object-cover"} style={{ objectPosition: image.position, transformOrigin: image.position }} />
        </div>
        <p className="p-4 text-sm leading-relaxed" lang={htmlLang[language]} dir="auto">
          {caption}
        </p>
      </article>
      <button type="button" onClick={onEditStyle} className="mx-auto mt-4 block cursor-pointer rounded-md text-sm font-medium text-rusty-spice hover:underline">
        Edit ad style →
      </button>
    </aside>
  );
}
