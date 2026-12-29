/** Display helpers shared by the campaign, planning and occasion screens. */

/** The currency of every new amount (D72). A campaign saved in another one keeps it. */
export const DEFAULT_CURRENCY = "USD";

/** Minor units and an ISO currency code, with cents only where there are some: 6000000 USD → "$60,000", 1050 → "$10.50". */
export function formatMoney(minor: number, currency: string): string {
  const digits = Math.round(minor) % 100 ? 2 : 0;
  return new Intl.NumberFormat("en", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(minor / 100);
}

/** A whole or decimal amount in the default currency: 24.15 → "$24.15". */
export const dollars = (amount: number) => formatMoney(amount * 100, DEFAULT_CURRENCY);

/** An ISO date (YYYY-MM-DD) as "23 Oct 2026", read in UTC so the day never shifts. */
export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso.slice(0, 10)}T00:00:00Z`),
  );
}

/** Two ISO dates as "14 Dec – 31 Dec 2026": the year once, or not at all, unless the dates are in different years. */
export function formatRange(from: string, to: string, year = true): string {
  const day = (iso: string, withYear: boolean) => (withYear ? formatDay(iso) : formatDay(iso).replace(/ \d{4}$/, ""));
  if (from === to) return day(to, year);
  return `${day(from, year && from.slice(0, 4) !== to.slice(0, 4))} – ${day(to, year)}`;
}

export function daysLabel(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1) return `In ${days} days`;
  if (days === -1) return "Yesterday";
  return `${-days} days ago`;
}

/** Currency units typed in a form (up to two decimals), as minor units for the API. Null when blank or invalid. */
export function toMinor(value: FormDataEntryValue | null): number | null {
  const text = String(value ?? "").replace(/,/g, "").trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : null;
}

export const objectiveLabels: Record<string, string> = {
  awareness: "Awareness",
  traffic: "Traffic",
  engagement: "Engagement",
  sales: "Sales",
};

export const presentationLabels: Record<string, string> = {
  on_model: "On a model",
  product_only: "Product only",
};

export const PLACEMENT = "Facebook Feed · single image";

/** Today's date where the business sells, as YYYY-MM-DD, whatever the server's clock zone. */
export const todayInPakistan = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
