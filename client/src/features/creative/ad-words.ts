import type { ItemOut, SelectionOut, SetDetailOut } from "@/features/shared/api-types";

/** The API's values in the words the ad screens use. */

export const itemName = (item: Pick<ItemOut, "kind" | "slot">) => `${item.kind === "visual" ? "Picture" : "Text"} ${item.slot}`;
export const pairName = (picture: ItemOut, text: ItemOut) => `${itemName(picture)} with ${itemName(text)}`;

export const languages: Record<string, string> = { english: "English", urdu: "Urdu", roman_urdu: "Roman Urdu" };
export const tones = ["warm", "playful", "elegant", "bold", "festive", "urgent", "minimal", "trustworthy"] as const;
export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export const ctaLabels: Record<string, string> = { SHOP_NOW: "Shop now", LEARN_MORE: "Learn more", ORDER_NOW: "Order now", GET_OFFER: "Get offer", SIGN_UP: "Sign up" };
/** The buttons Facebook Feed offers for each objective, the usual one first (format_rules.py). */
export const ctasFor: Record<string, string[]> = {
  sales: ["SHOP_NOW", "ORDER_NOW", "GET_OFFER"],
  traffic: ["LEARN_MORE", "SHOP_NOW"],
  awareness: ["LEARN_MORE"],
  engagement: ["LEARN_MORE", "SIGN_UP"],
};

/** Urdu is written right to left in its own typeface, which `lang="ur"` turns on. Roman Urdu uses Latin letters, so it has no `lang`. */
export const script = (language: string): { dir: "rtl" | "ltr"; lang?: string } => (language === "urdu" ? { dir: "rtl", lang: "ur" } : { dir: "ltr", lang: language === "english" ? "en" : undefined });

const working = (item: ItemOut) => item.status === "pending" || item.operation?.status === "running" || (item.status === "ready" && (!item.review || item.review.status === "pending"));

/** Something of this set is still being made or reviewed. */
export const setWorking = (set: SetDetailOut) => set.status === "running" || (set.current && set.items.some(working));

/** Changes whenever this set has something new to show, so a screen knows when to read it again. */
export const setMark = (set: SetDetailOut) =>
  [set.id, set.status, set.current, ...set.items.map((item) => [item.status, item.version?.id, item.operation?.id, item.operation?.status, item.review?.id, item.review?.status].join(":"))].join("|");

/** The same for the chosen ad on the review screen. */
export const choiceMark = (selection: SelectionOut) => [selection.revision, selection.stage, selection.fingerprint, ...selection.blockers].join("|");
