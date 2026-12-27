/** Example photography by product type, shared by the hero and the inspiration cards. Stock art, never the business's own. */
export const categories = {
  Clothing: { image: "saffron", position: "80% 25%", idea: "Golden hour", tip: "Pair warm light with a full-length look to show the drape.", noun: "clothing" },
  Footwear: { image: "sneakers", position: "94% center", idea: "Street light", tip: "Show the texture of the sole against sunlit stone.", noun: "footwear" },
  Bags: { image: "satchel", position: "88% 32%", idea: "On the move", tip: "Show the strap length and scale with an over-the-shoulder view.", noun: "bags" },
} as const;

export type Category = keyof typeof categories;

/** The brand profile's fashion category, mapped to the examples we have photos for. */
export function categoryFor(fashionCategory: string | null | undefined): Category {
  if (fashionCategory === "Footwear") return "Footwear";
  if (fashionCategory === "Accessories") return "Bags";
  return "Clothing";
}
