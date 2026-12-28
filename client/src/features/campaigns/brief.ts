/** The values of the campaign brief and the choices it offers (FR-024, FR-025). */

import type { BriefOut, CampaignDetail, OccurrenceOut } from "@/features/shared/api-types";

/** What the campaign itself stores. */
export const campaignFields = ["name", "objective", "product_name", "product_description", "presentation_mode"] as const;
/** Guidance for the plan draft only. */
export const planningFields = ["occasion", "starts_on", "budget_kind", "budget", "currency", "notes"] as const;

export type CampaignField = (typeof campaignFields)[number];
export type PlanningField = (typeof planningFields)[number];
export type BriefField = CampaignField | PlanningField;
export type Brief = Record<BriefField, string>;

/** A campaign's own values at one revision. */
export type StoredBrief = { revision: number; values: Record<CampaignField, string> };

export function storedBrief(campaign: CampaignDetail): StoredBrief {
  const values = Object.fromEntries(campaignFields.map((name) => [name, campaign[name] ?? ""])) as StoredBrief["values"];
  return { revision: campaign.revision, values };
}

export const occasionRef = (o: { occasion_id: string; occurrence: string }) => `${o.occasion_id}|${o.occurrence}`;

/** The occasion to preselect, if it is still one that can be chosen. */
export function offeredOccasion(occasions: OccurrenceOut[] | null, wanted?: string): string {
  return wanted && occasions?.some((o) => occasionRef(o) === wanted) ? wanted : "";
}

export const blankPlanning: Record<PlanningField, string> = { occasion: "", starts_on: "", budget_kind: "lifetime", budget: "", currency: "PKR", notes: "" };

/** A plan's own dates and budget, as the starting point for the next draft. */
export function planningFrom(plan: BriefOut, occasions: OccurrenceOut[] | null, today: string): Record<PlanningField, string> {
  return {
    occasion: offeredOccasion(occasions, plan.occasion ? occasionRef(plan.occasion) : undefined),
    starts_on: plan.starts_on >= today ? plan.starts_on : "",
    budget_kind: plan.budget.kind,
    budget: String(Math.round(plan.budget.amount_minor / 100)),
    currency: plan.budget.currency,
    notes: "",
  };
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
  { value: "on_model", label: "On a model", description: "Show the fit and scale", suffix: "" },
  { value: "product_only", label: "Product only", description: "Focus on product details", suffix: "-flat" },
];
