/** Dividing a plan's days and money over its phases, by the API's rules (FR-027, FR-028). */

export type PhaseSpan = { starts_on: string; ends_on: string; allocation_minor: number };

const DAY_MS = 86_400_000;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const addDays = (day: string, days: number) => new Date(time(day) + days * DAY_MS).toISOString().slice(0, 10);

/** Days from the first to the last, both included. Zero when either is missing or they are the wrong way round. */
export function dayCount(from: string, to: string): number {
  const days = Math.round((time(to) - time(from)) / DAY_MS) + 1;
  return days > 0 ? days : 0;
}

/** True when the phases follow each other without gaps from the first campaign day to the last. */
export function coversEveryDay(phases: Pick<PhaseSpan, "starts_on" | "ends_on">[], from: string, to: string): boolean {
  let next = from;
  for (const phase of phases) {
    if (phase.starts_on !== next || !dayCount(phase.starts_on, phase.ends_on)) return false;
    next = addDays(phase.ends_on, 1);
  }
  return dayCount(from, to) > 0 && next === addDays(to, 1);
}

/** `whole` in integer parts proportional to the weights, each at least 1. Expects `whole` to be enough for that. */
function share(weights: number[], whole: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  let weight = 0;
  let used = 0;
  return weights.map((each, i) => {
    weight += each;
    const end = Math.min(Math.max(Math.round((whole * weight) / sum), used + 1), whole - (weights.length - 1 - i));
    const part = end - used;
    used = end;
    return part;
  });
}

/**
 * The phases over new dates and a new total, each keeping its share of the days and of the money.
 * Null when there is not at least one day and some budget for every phase.
 */
export function fitPhases(phases: PhaseSpan[], from: string, to: string, totalMinor: number): PhaseSpan[] | null {
  const count = phases.length;
  const days = dayCount(from, to);
  if (!count || days < count || totalMinor < count) return null;
  const unit = totalMinor % 100 === 0 && totalMinor / 100 >= count ? 100 : 1;
  const lengths = share(phases.map((p) => dayCount(p.starts_on, p.ends_on)), days);
  const amounts = share(phases.map((p) => p.allocation_minor), totalMinor / unit);
  let start = from;
  return lengths.map((length, i) => {
    const phase = { starts_on: start, ends_on: addDays(start, length - 1), allocation_minor: amounts[i] * unit };
    start = addDays(start, length);
    return phase;
  });
}
