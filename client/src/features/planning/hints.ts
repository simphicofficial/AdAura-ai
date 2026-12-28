/** The planning fields of a form, as the API takes them (FR-025). Shared by the new and the existing campaign brief. */

import { toMinor } from "@/features/shared/format";

export const currencies = ["PKR", "INR", "BDT", "USD"];

/** The API's limit (10^12 minor units), in whole currency units. */
export const MAX_BUDGET = 10_000_000_000;
const MAX_NOTES = 1000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function formDay(form: FormData, name: string): string | null {
  const value = String(form.get(name) ?? "");
  return DAY.test(value) ? value : null;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/**
 * What the API has no field for travels to the planner in its notes: the audience, how long to run and an
 * occasion that is not in the business's calendar (docs/agent/CONFLICTS.md).
 */
export function plannerNotes(form: FormData): string {
  const days = Number(text(form, "days"));
  return [
    text(form, "audience") && `Target audience: ${text(form, "audience")}.`,
    days > 0 && `Run for ${days} ${days === 1 ? "day" : "days"}.`,
    text(form, "occasion") && !text(form, "occasion_ref") && `Occasion: ${text(form, "occasion")}.`,
    text(form, "notes"),
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, MAX_NOTES);
}

export function planHints(form: FormData) {
  const [occasionId, occurrence] = text(form, "occasion_ref").split("|");
  const currency = text(form, "currency");
  const kind = text(form, "budget_kind");
  return {
    occasion_id: occasionId || null,
    occurrence: occasionId ? occurrence || null : null,
    starts_on: formDay(form, "starts_on"),
    budget_minor: toMinor(form.get("budget")),
    budget_kind: kind === "daily" || kind === "lifetime" ? (kind as "daily" | "lifetime") : null,
    currency: currencies.includes(currency) ? (currency as "PKR") : null,
    notes: plannerNotes(form) || null,
  };
}

/** The same fields in words, for asking again for a plan that is still waiting for approval. */
export function planningWords(form: FormData): string {
  const start = formDay(form, "starts_on");
  const budget = text(form, "budget");
  return [
    start && `Start on ${start}.`,
    budget && `Use a ${text(form, "budget_kind") === "lifetime" ? "total" : "daily"} budget of ${text(form, "currency") || "PKR"} ${budget}.`,
    plannerNotes(form),
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, MAX_NOTES);
}
