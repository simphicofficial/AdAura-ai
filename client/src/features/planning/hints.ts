/** The planning fields of a form, as the API takes them (FR-025). Shared by the new and the existing campaign brief. */

import { toMinor } from "@/features/shared/format";

export const currencies = ["PKR", "INR", "BDT", "USD"];

/** The API's limit (10^12 minor units), in whole currency units. */
export const MAX_BUDGET = 10_000_000_000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function formDay(form: FormData, name: string): string | null {
  const value = String(form.get(name) ?? "");
  return DAY.test(value) ? value : null;
}

export function planHints(form: FormData) {
  const [occasionId, occurrence] = String(form.get("occasion") ?? "").split("|");
  const currency = String(form.get("currency") ?? "");
  const kind = String(form.get("budget_kind") ?? "");
  const notes = String(form.get("notes") ?? "").trim();
  return {
    occasion_id: occasionId || null,
    occurrence: occasionId ? occurrence || null : null,
    starts_on: formDay(form, "starts_on"),
    budget_minor: toMinor(form.get("budget")),
    budget_kind: kind === "daily" || kind === "lifetime" ? (kind as "daily" | "lifetime") : null,
    currency: currencies.includes(currency) ? (currency as "PKR") : null,
    notes: notes || null,
  };
}
