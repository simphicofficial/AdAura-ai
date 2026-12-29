/** The planning fields of a form, as the API takes them (FR-025). Shared by the new and the existing campaign brief. */

import { DEFAULT_CURRENCY, toMinor } from "@/features/shared/format";

export const currencies = ["USD", "PKR", "INR", "BDT"];

/** The API's limit (10^12 minor units), in whole currency units. */
export const MAX_BUDGET = 10_000_000_000;
const MAX_NOTES = 1000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function formDay(form: FormData, name: string): string | null {
  const value = String(form.get(name) ?? "");
  return DAY.test(value) ? value : null;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** An occasion that is not in the business's calendar travels to the planner in its notes (docs/agent/CONFLICTS.md). */
function plannerNotes(form: FormData): string {
  return [
    text(form, "occasion") && !text(form, "occasion_ref") && `Occasion: ${text(form, "occasion")}.`,
    text(form, "notes"),
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, MAX_NOTES);
}

/** What the campaign keeps of the planning fields. A budget is an amount with its kind and currency, or nothing. */
export function briefWishes(form: FormData) {
  const currency = text(form, "currency");
  const kind = text(form, "budget_kind");
  const amount = toMinor(form.get("budget"));
  return {
    audience: text(form, "audience") || null,
    starts_on: formDay(form, "starts_on"),
    days: Number(text(form, "days")) || null,
    budget_minor: amount,
    budget_kind: amount && (kind === "daily" || kind === "lifetime") ? (kind as "daily" | "lifetime") : null,
    currency: amount && currencies.includes(currency) ? (currency as "USD") : null,
  };
}

export function planHints(form: FormData) {
  const [occasionId, occurrence] = text(form, "occasion_ref").split("|");
  return {
    occasion_id: occasionId || null,
    occurrence: occasionId ? occurrence || null : null,
    ...briefWishes(form),
    notes: plannerNotes(form) || null,
  };
}

/** The same fields in words, for asking again for a plan that is still waiting for approval. */
export function planningWords(form: FormData): string {
  const start = formDay(form, "starts_on");
  const budget = text(form, "budget");
  const days = Number(text(form, "days"));
  return [
    text(form, "audience") && `Target audience: ${text(form, "audience")}.`,
    days > 0 && `Run for ${days} ${days === 1 ? "day" : "days"}.`,
    start && `Start on ${start}.`,
    budget && `Use a ${text(form, "budget_kind") === "lifetime" ? "total" : "daily"} budget of ${text(form, "currency") || DEFAULT_CURRENCY} ${budget}.`,
    plannerNotes(form),
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, MAX_NOTES);
}
