import { sampleImages } from "@/features/preview/sample";

/**
 * Illustrative daily Meta results for the Performance preview. Deterministic, so every render and
 * every test sees the same numbers. Replace with the insights read once the API route exists.
 */

export const LAST_DAY = "2026-12-10";
const DAYS = 200;

export type AdId = "courtyard" | "studio" | "flatlay";
export const ads: { id: AdId; name: string; campaign: string; campaignId: string; src: string; start: number }[] = [
  { id: "courtyard", name: "Lifestyle courtyard", campaign: "Autumn edit · Emerald", campaignId: "autumn", src: sampleImages.editorial, start: 0 },
  { id: "studio", name: "Studio front", campaign: "Autumn edit · Emerald", campaignId: "autumn", src: sampleImages.studio, start: 0 },
  { id: "flatlay", name: "Flat lay", campaign: "Winter textures", campaignId: "winter", src: sampleImages.flatlay, start: DAYS - 3 },
];
export const campaigns = [
  { id: "all", label: "All campaigns" },
  { id: "autumn", label: "Autumn edit · Emerald" },
  { id: "winter", label: "Winter textures" },
];

export type DayRow = { date: string; impressions: number; reach: number; clicks: number; spend: number };
export type AdDay = DayRow & { ad: AdId };

function random(seed: number) {
  let t = seed;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function isoDay(offsetFromLast: number) {
  const d = new Date(`${LAST_DAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - offsetFromLast);
  return d.toISOString().slice(0, 10);
}

/** One row per ad per day, oldest first. */
export const adDays: AdDay[] = (() => {
  const rows: AdDay[] = [];
  const rand = random(42);
  for (let i = 0; i < DAYS; i++) {
    const date = isoDay(DAYS - 1 - i);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const weekend = weekday === 5 || weekday === 6 ? 1.18 : weekday === 1 ? 0.92 : 1;
    const season = 1 + 0.25 * Math.sin((i / DAYS) * Math.PI * 1.6);
    for (const ad of ads) {
      if (i < ad.start) continue;
      const base = ad.id === "courtyard" ? 3900 : ad.id === "studio" ? 3300 : 2600;
      const impressions = Math.round(base * season * weekend * (0.88 + rand() * 0.24));
      let ctr = ad.id === "courtyard" ? 0.0285 : ad.id === "studio" ? 0.022 : 0.024;
      // Studio front fatigues over the last seven days: the creative refresh flag below.
      if (ad.id === "studio" && i >= DAYS - 7) ctr = 0.013;
      ctr *= 0.9 + rand() * 0.2;
      const clicks = Math.round(impressions * ctr);
      const cpm = 5.6 + rand() * 0.9;
      rows.push({
        ad: ad.id,
        date,
        impressions,
        reach: Math.round(impressions * (0.62 + rand() * 0.08)),
        clicks,
        spend: Math.round((impressions / 1000) * cpm * 100) / 100,
      });
    }
  }
  return rows;
})();

export const allDates = [...new Set(adDays.map((r) => r.date))];

export type Totals = { impressions: number; reach: number; clicks: number; spend: number };
export const sum = (rows: DayRow[]): Totals =>
  rows.reduce(
    (t, r) => ({ impressions: t.impressions + r.impressions, reach: t.reach + r.reach, clicks: t.clicks + r.clicks, spend: t.spend + r.spend }),
    { impressions: 0, reach: 0, clicks: 0, spend: 0 },
  );

export const rates = (t: Totals) => ({
  ctr: t.impressions ? (t.clicks / t.impressions) * 100 : 0,
  cpc: t.clicks ? t.spend / t.clicks : 0,
  cpm: t.impressions ? (t.spend / t.impressions) * 1000 : 0,
  frequency: t.reach ? t.impressions / t.reach : 0,
});

/** Days between two ISO dates, inclusive. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function shiftDay(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Daily totals for a date window and campaign filter. Missing days count as zero. */
export function daily(from: string, to: string, campaign: string, ad?: AdId): DayRow[] {
  const keep = adDays.filter(
    (r) => r.date >= from && r.date <= to && (campaign === "all" || ads.find((a) => a.id === r.ad)?.campaignId === campaign) && (!ad || r.ad === ad),
  );
  const out: DayRow[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) {
    const day = keep.filter((r) => r.date === d);
    out.push({ date: d, ...sum(day) });
  }
  return out;
}

export const plannedDailySpend = 70;
