/** Month arithmetic for the calendar grid, all in UTC on ISO dates (YYYY-MM-DD). */

export type Cell = { date: string; inMonth: boolean };

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Whole Monday-first weeks covering the month: 35 or 42 cells (28 for a February starting Monday). */
export function monthCells(month: string): Cell[] {
  const [year, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(year, m - 1, 1));
  const last = new Date(Date.UTC(year, m, 0));
  const lead = (first.getUTCDay() + 6) % 7;
  const total = Math.ceil((lead + last.getUTCDate()) / 7) * 7;
  return Array.from({ length: total }, (_, i) => {
    const day = new Date(Date.UTC(year, m - 1, 1 - lead + i));
    return { date: iso(day), inMonth: day.getUTCMonth() === m - 1 };
  });
}

export function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}

export function shiftMonth(month: string, by: number): string {
  const [year, m] = month.split("-").map(Number);
  return iso(new Date(Date.UTC(year, m - 1 + by, 1))).slice(0, 7);
}

export function monthBounds(month: string): { from: string; to: string } {
  const [year, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: iso(new Date(Date.UTC(year, m, 0))) };
}

export const regionNames: Record<string, string> = { PK: "Pakistan", IN: "India", BD: "Bangladesh" };
