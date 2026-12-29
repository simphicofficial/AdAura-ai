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

type Direction = { intent: string; difference: string; competitor: string; focus: string };

/** The member's direction as one request for the rewrite. A competitor's website is named, not sent as a link. */
export function guidanceFrom({ intent, difference, competitor, focus }: Direction): string {
  const rival = competitor.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[./]/)[0];
  return [
    `Goal: ${intent}.`,
    `What makes the product different: ${difference.trim()}`,
    rival && `Set it apart from ${rival}, without naming them.`,
    focus.trim() && `What competitors emphasize: ${focus.trim()}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A full web address without a sign-in in it, or nothing. */
export function destination(raw: string): string {
  try {
    const url = new URL(raw.trim());
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return "";
}
