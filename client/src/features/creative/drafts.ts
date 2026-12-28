import type { Copy } from "@/features/campaigns/campaign-local";
import type { AdTextOut } from "@/features/shared/api-types";
import { ctaLabels, ctasFor } from "./ad-words";

/** What Facebook Feed texts may hold on the server (format_rules.py). The prototype allows more: docs/agent/CONFLICTS.md. */
export const LIMITS = { headline: 40, caption: 125, description: 30, hashtags: 5 };

export const intents = ["Sell a product", "Introduce a collection", "Drive traffic", "Start a conversation"];
export const intentFor = (objective: string) => ({ traffic: intents[2], engagement: intents[3], awareness: intents[1] })[objective] ?? intents[0];
export const styles = ["Direct", "Editorial", "Conversational"];

export function formatTags(raw: string): string[] {
  const words = raw
    .split(/[\s,#]+/u)
    .map((word) => word.replace(/[^\p{L}\p{M}\p{N}_]/gu, ""))
    .filter(Boolean);
  return [...new Map(words.map((word) => [word.toLowerCase(), word])).values()].map((word) => `#${word}`);
}

export const fromApi = (text: AdTextOut, index: number): Copy => ({
  style: styles[index] ?? `Text ${index + 1}`,
  headline: text.headline,
  caption: text.primary_text,
  description: text.description,
  hashtags: text.hashtags.join(" "),
  cta: ctaLabels[text.cta] ?? text.cta,
});

/** The API's button for a written one, when this objective offers it. */
export const ctaCode = (label: string, objective: string) => (ctasFor[objective] ?? []).find((code) => ctaLabels[code].toLowerCase() === label.trim().toLowerCase());

export const toApi = (copy: Copy, objective: string) => ({
  headline: copy.headline.trim(),
  primary_text: copy.caption.trim(),
  description: copy.description.trim(),
  hashtags: formatTags(copy.hashtags),
  cta: ctaCode(copy.cta, objective) ?? "",
});

export const sameText = (copy: Copy, text: AdTextOut, objective: string) => {
  const wanted = toApi(copy, objective);
  return wanted.headline === text.headline && wanted.primary_text === text.primary_text && wanted.description === text.description && wanted.cta === text.cta && wanted.hashtags.join() === text.hashtags.join();
};

/** Cuts at a word, so that a draft always fits. */
function short(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

type Direction = { product: string; brand: string; name: string; difference: string; focus: string; intent: string; objective: string; round: number };

/**
 * The prototype's three directions, written in the browser from the member's own words. The competitor's
 * theme picks the opening line; nothing is claimed about them.
 */
export function writeDrafts({ product, brand, name, difference, focus, intent, objective, round }: Direction): Copy[] {
  const detail = difference.trim().replace(/[.!]+$/, "");
  const theme = /price|sale|discount|cost|budget/i.test(focus) ? "value" : /trend|style|look|design/i.test(focus) ? "style" : /material|craft|quality|detail/i.test(focus) ? "craft" : focus.trim() ? "contrast" : "standard";
  const hook = { value: "Look beyond the price tag.", style: "What makes a look your own?", craft: "Take a closer look.", contrast: "Here’s what sets us apart.", standard: "One detail makes the difference." }[theme];
  const question = { value: "What makes a piece worth keeping?", style: "How would you style this?", craft: "Which detail catches your eye?", contrast: "What matters most to you?", standard: `What do you look for in ${product.toLowerCase()}?` }[theme];
  const lead = ["Find your next favourite", "Meet the collection", "See the full edit", "Which would you choose?"][intents.indexOf(intent)] ?? "Find your next favourite";
  const offered = (ctasFor[objective] ?? ["LEARN_MORE"]).map((code) => ctaLabels[code]);
  const key = (text: string) => text.replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  const tags = formatTags(`${key(brand)} ${key(product)}`).join(" ");
  const captions =
    round % 2
      ? [`${detail}.\n${hook} ${lead} with ${brand}.`, `Behind the look\n\n${product} from ${brand}. ${detail}.`, `On your wish list? ${product} might be the one.\n${detail}.`]
      : [`${hook} ${lead} with ${brand}.`, `${hook}\n\n${detail}. Discover ${product} in our latest edit.`, `${question}\n${detail}. ${lead}.`];
  return [
    { style: styles[0], headline: short(lead, LIMITS.headline), caption: short(captions[0], LIMITS.caption), description: short(detail, LIMITS.description), hashtags: tags, cta: offered[0] },
    { style: styles[1], headline: short(`The ${brand} edit`, LIMITS.headline), caption: short(captions[1], LIMITS.caption), description: short(`${product} · ${name}`, LIMITS.description), hashtags: `${tags} #TheEdit`, cta: offered[1] ?? offered[0] },
    { style: styles[2], headline: short(product, LIMITS.headline), caption: short(captions[2], LIMITS.caption), description: short(`${brand} · ${product}`, LIMITS.description), hashtags: `${tags} #MyStyle`, cta: offered[0] },
  ];
}

/** A full web address without a sign-in in it, or nothing. */
export function destination(raw: string): string {
  try {
    const url = new URL(raw.trim());
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return "";
}
