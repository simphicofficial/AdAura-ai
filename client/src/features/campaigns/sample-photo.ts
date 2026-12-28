import type { Category } from "@/features/overview/categories";

/** Example photography for a campaign that has no picture of its own in the list. Never the business's product. */
export type SamplePhoto = { src: string; wide: boolean };

const clothing: SamplePhoto[] = [
  { src: "/sample/editorial.webp", wide: false },
  { src: "/sample/studio.webp", wide: false },
  { src: "/sample/midnight.png", wide: true },
  { src: "/landing/saffron.webp", wide: true },
];

export function samplePhoto(product: string, category: Category, index = 0): SamplePhoto {
  if (/shoe|sneaker|footwear|trainer/i.test(product)) return { src: "/landing/sneakers.webp", wide: true };
  if (/bag|satchel/i.test(product)) return { src: "/landing/satchel.webp", wide: true };
  if (category === "Footwear") return { src: "/landing/sneakers.webp", wide: true };
  if (category === "Bags") return { src: "/landing/satchel.webp", wide: true };
  return clothing[index % clothing.length];
}

/** The example picture of a photo style, for this kind of product. */
export function stylePhoto(product: string, category: Category, mode: string): { src: string; className: string } {
  const flat = mode === "product_only";
  const { src } = samplePhoto(product, category);
  if (!src.startsWith("/landing/")) return flat ? { src: "/landing/saffron-flat.webp", className: "shot flat" } : { src: "/sample/studio.webp", className: "shot" };
  return flat ? { src: src.replace(".webp", "-flat.webp"), className: "shot flat" } : { src, className: "shot wide-photo" };
}
