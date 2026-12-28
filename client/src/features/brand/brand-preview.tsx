import Image from "next/image";

export const languages = [
  ["roman_urdu", "Roman Urdu", "Naya collection aa gaya"],
  ["english", "English", "The new collection is here"],
  ["urdu", "Urdu", "نیا کلیکشن آ گیا"],
];
export const voices = [
  ["Elegant & warm", "Elegant and warm", "Graceful and inviting"],
  ["Confident & expressive", "Confident", "Bold and energetic"],
  ["Minimal & understated", "Minimal", "Few words, quiet luxury"],
];
export const styles = [["lifestyle", "Lifestyle"], ["studio", "Studio"], ["product_only", "Product only"]];
const captions = [
    ['Apne andaaz ko ek naya rang dein.','Apna andaaz, apni pehchaan.','Naya collection. Aap ke liye.'],
    ['A little something new for your everyday style.','Make the new collection yours.','New arrivals. Everyday essentials.'],
    ['آپ کے انداز کے لیے کچھ نیا۔','اپنا انداز، اپنی پہچان۔','نیا کلیکشن۔ آپ کے لیے۔']
  ];

export function Picture({ category, treatment }: { category: string; treatment: string }) {
  const product = category === "Footwear" ? "sneakers" : category === "Bags" ? "satchel" : category === "Menswear" ? "midnight" : "";
  const suffix = treatment === "lifestyle" ? "" : "-flat";
  const src = product ? (product === "midnight" ? "/sample/midnight" + suffix + ".png" : "/landing/" + product + suffix + ".webp")
    : "/sample/" + (treatment === "studio" ? "studio" : treatment === "product_only" ? "flatlay" : "editorial") + ".webp";
  return <Image src={src} alt="" width={560} height={680} unoptimized style={{
    objectPosition: product ? "85% center" : "center top", filter: product && treatment === "studio" ? "grayscale(1)" : undefined,
  }} />;
}

type Preview = {
  brand_name: string; fashion_category: string; primary_market: string;
  copy_language: string; brand_voice: string; visual_treatment: string;
};

export function BrandPreview({ draft, creative, onEdit }: { draft: Preview; creative: boolean; onEdit: () => void }) {
  const name = draft.brand_name.trim() || "Your brand";
  const lang = Math.max(0, languages.findIndex(([value]) => value === draft.copy_language));
  const voice = Math.max(0, voices.findIndex(([value]) => value === draft.brand_voice));
  return (
    <aside aria-label="Sample advertisement" className="brand-preview">
      <div className="brand-cap">Ad preview<span>Sample</span></div>
      <article>
        <div className="brand-byline">
          <span aria-hidden>{name.charAt(0).toUpperCase()}</span>
          <div><strong>{name}</strong><small>Sponsored</small></div>
        </div>
        <div className="brand-photo"><Picture category={draft.fashion_category} treatment={draft.visual_treatment} /></div>
        <div className="brand-caption">
          <p lang={["ur-Latn","en","ur"][lang]} dir={lang === 2 ? "rtl" : "ltr"}>{captions[lang][voice]}</p>
          <small>{[draft.fashion_category,draft.primary_market.trim()].filter(Boolean).join(" \u00b7 ")}</small>
        </div>
      </article>
      <button type="button" className="brand-edit" onClick={onEdit}>
        {creative ? "Edit brand details" : "Edit ad style"} {"\u2192"}
      </button>
    </aside>
  );
}
