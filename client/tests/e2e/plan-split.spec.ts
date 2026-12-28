import { expect, test } from "@playwright/test";
import { fitPhases } from "../../src/features/planning/split";

// Splitting a plan's days and money over its phases (FR-027, FR-028): no page needed.
const phase = (starts_on: string, ends_on: string, allocation_minor: number) => ({ starts_on, ends_on, allocation_minor });
const three = [
  phase("2026-10-23", "2026-10-26", 2_400_000),
  phase("2026-10-27", "2026-10-31", 2_100_000),
  phase("2026-11-01", "2026-11-06", 1_500_000),
];

test("phases keep their share of the days and the budget", () => {
  expect(fitPhases(three, "2026-10-23", "2026-11-06", 6_000_000)).toEqual(three);
  expect(fitPhases(three, "2026-12-01", "2026-12-30", 12_000_000)).toEqual([
    phase("2026-12-01", "2026-12-08", 4_800_000),
    phase("2026-12-09", "2026-12-18", 4_200_000),
    phase("2026-12-19", "2026-12-30", 3_000_000),
  ]);
});

test("the parts always add up, in whole currency units where the total allows", () => {
  const parts = fitPhases(three, "2026-10-23", "2026-11-06", 1_000_100)!.map((p) => p.allocation_minor);
  expect(parts.reduce((a, b) => a + b, 0)).toBe(1_000_100);
  expect(parts.every((part) => part % 100 === 0)).toBe(true);
  const odd = fitPhases(three, "2026-10-23", "2026-11-06", 1_000_033)!.map((p) => p.allocation_minor);
  expect(odd.reduce((a, b) => a + b, 0)).toBe(1_000_033);
});

test("every phase gets at least a day and some budget, or nothing is changed", () => {
  const lopsided = [phase("2026-10-01", "2026-10-28", 9_900), phase("2026-10-29", "2026-10-29", 50), phase("2026-10-30", "2026-10-30", 50)];
  expect(fitPhases(lopsided, "2026-11-01", "2026-11-03", 300)).toEqual([
    phase("2026-11-01", "2026-11-01", 100),
    phase("2026-11-02", "2026-11-02", 100),
    phase("2026-11-03", "2026-11-03", 100),
  ]);
  expect(fitPhases(three, "2026-11-01", "2026-11-02", 6_000_000)).toBeNull();
  expect(fitPhases(three, "2026-11-01", "2026-11-10", 2)).toBeNull();
  expect(fitPhases(three, "2026-11-10", "2026-11-01", 6_000_000)).toBeNull();
});
