/** The values of the campaign brief and the choices it offers (FR-024, FR-025). */

import type { BriefOut, CampaignDetail, OccurrenceOut, PlanOut } from "@/features/shared/api-types";
import { DEFAULT_CURRENCY, formatMoney } from "@/features/shared/format";

/** What the campaign itself stores. */
export const campaignFields = ["name", "objective", "product_name", "product_description", "presentation_mode"] as const;
/** What the brief asks of the plan, which the campaign stores too, for the whole team (FR-025). */
export const wishFields = ["audience", "starts_on", "days", "budget_kind", "budget"] as const;
/** The whole planning part. The platform is fixed; the occasion and the notes only go with a plan request. */
export const planningFields = ["audience", "platform", "occasion", "starts_on", "days", "budget_kind", "budget", "notes"] as const;

export type CampaignField = (typeof campaignFields)[number];
export type PlanningField = (typeof planningFields)[number];
export type WishField = (typeof wishFields)[number];
export type BriefField = CampaignField | PlanningField;
export type Planning = Record<PlanningField, string>;
export type Brief = Record<BriefField, string>;

/** A campaign's own values at one revision. */
export type StoredBrief = { revision: number; values: Record<CampaignField, string>; wishes: Record<WishField, string> };

export function storedBrief(campaign: CampaignDetail): StoredBrief {
  const values = Object.fromEntries(campaignFields.map((name) => [name, campaign[name] ?? ""])) as StoredBrief["values"];
  return { revision: campaign.revision, values, wishes: storedWishes(campaign) };
}

/** Empty where the brief says nothing. */
function storedWishes(campaign: CampaignDetail): Record<WishField, string> {
  return {
    audience: campaign.audience ?? "",
    starts_on: campaign.starts_on ?? "",
    days: campaign.days ? String(campaign.days) : "",
    budget_kind: campaign.budget_kind ?? "",
    budget: campaign.budget_minor ? String(Math.round(campaign.budget_minor / 100)) : "",
  };
}

/** What the planning fields begin with: the newest plan's values, under any the team saved after it. */
export function planningOf(campaign: CampaignDetail, plan: PlanOut | null, today: string, audience: string): { planning: Planning; currency: string } {
  const planning = plan ? planningFrom(plan.brief) : startPlanning(today, audience);
  const currency = plan?.brief.budget.currency ?? DEFAULT_CURRENCY;
  const saved = campaign.wishes_saved_at;
  if (!saved || (plan && Date.parse(plan.created_at) >= Date.parse(saved))) return { planning, currency };
  const wishes = Object.entries(storedWishes(campaign)).filter(([, value]) => value);
  return { planning: { ...planning, ...Object.fromEntries(wishes) }, currency: campaign.currency ?? currency };
}

export const occasionRef = (o: { occasion_id: string; occurrence: string }) => `${o.occasion_id}|${o.occurrence}`;

/** The business's own occasion with this name, so that the planner gets its real date. */
export const occasionNamed = (occasions: OccurrenceOut[] | null, name: string) => occasions?.find((o) => o.name.toLowerCase() === name.trim().toLowerCase());

/** The name of the occasion chosen on the calendar, if it is still offered. */
export function offeredOccasion(occasions: OccurrenceOut[] | null, wanted?: string): string {
  return (wanted && occasions?.find((o) => occasionRef(o) === wanted)?.name) || "";
}

/** The prototype's starting values: today, two weeks and a small daily budget. */
export function startPlanning(today: string, audience = ""): Planning {
  return { audience, platform: "Facebook", occasion: "", starts_on: today, days: "14", budget_kind: "daily", budget: "10", notes: "" };
}

/** A plan's own dates and budget, as the starting point for the next draft. */
export function planningFrom(plan: BriefOut): Planning {
  return {
    audience: plan.audience,
    platform: "Facebook",
    occasion: plan.occasion?.name ?? "",
    starts_on: plan.starts_on,
    days: String(plan.days),
    budget_kind: plan.budget.kind,
    budget: String(Math.round(plan.budget.amount_minor / 100)),
    notes: "",
  };
}

/** The longest plan the API drafts (FR-025). */
export const MAX_DAYS = 90;

/** The prototype's checks before a plan is drafted. Returns the first field to correct and why. */
export function planProblem(brief: Brief, currency: string): { field: BriefField; message: string } | null {
  const required: [BriefField, string][] = [["name", "campaign name"], ["product_name", "product or collection"], ["objective", "campaign goal"], ["starts_on", "start date"], ["days", "duration in days"], ["budget", "budget"]];
  for (const [field, label] of required) if (!brief[field].trim()) return { field, message: `Enter ${label}.` };
  const days = Number(brief.days);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) return { field: "days", message: `Choose a duration of 1 to ${MAX_DAYS} days.` };
  const budget = Number(brief.budget);
  if (!Number.isInteger(budget) || budget < 1 || budget > 100_000_000) return { field: "budget", message: `Use a whole budget between ${formatMoney(100, currency)} and ${formatMoney(10_000_000_000, currency)}.` };
  return null;
}

/** In the prototype's order, with one plain reason each. */
export const goals = [
  { value: "sales", label: "Sales", description: "Get more orders" },
  { value: "traffic", label: "Traffic", description: "Bring people to your store" },
  { value: "engagement", label: "Engagement", description: "Start conversations" },
  { value: "awareness", label: "Awareness", description: "Reach new shoppers" },
];

/** The API has these two; Lifestyle is a picture style of the brand, not of one campaign. */
export const photoStyles = [
  { value: "on_model", label: "On a model", description: "Show the fit and scale" },
  { value: "product_only", label: "Product only", description: "Focus on product details" },
];
