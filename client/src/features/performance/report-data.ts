// The prototype's fixed 90-day example, for Facebook only. These are not provider measurements.
import { dollars } from "@/features/shared/format";
export const campaigns = [
  { id: "emerald", name: "Autumn edit, Emerald", image: "/sample/studio.webp" },
  { id: "textures", name: "Winter textures", image: "/sample/midnight.png" },
];
export const labels = {
  spend: "Ad spend", clicks: "Clicks", ctr: "Click-through rate", orders: "Conversions",
  roas: "ROAS", reach: "Reach", views: "Impressions", revenue: "Revenue",
};
export type Metric = keyof typeof labels;
export const metrics = Object.keys(labels) as Metric[];
export const primary: Metric[] = ["spend", "clicks", "ctr", "orders", "roas"];
export const day = (offset: number) => new Date(Date.UTC(2026, 11, 10 - offset));
export const date = (offset: number) => day(offset).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const number = (value: number) => Math.round(value).toLocaleString("en-US");
export function format(metric: Metric, value: number) {
  if (metric === "spend" || metric === "revenue") return dollars(Math.round(value));
  if (metric === "ctr") return value.toFixed(2) + "%";
  if (metric === "roas") return value.toFixed(2) + "×";
  return number(value);
}

export const records = campaigns.flatMap((campaign, j) =>
  Array.from({ length: 90 }, (_, offset) => {
    const factor = 1 - Math.floor(offset / 7) * 0.02;
    const baseline = j ? [17, 21, 14, 29, 22, 20, 24] : [97, 159, 128, 86, 142, 114, 128];
    const clicks = Math.round(baseline[offset % 7] * factor);
    const spend = Math.round((j ? 1200 : 2772) * factor) / 100;
    const views = Math.round(clicks / (j ? 0.013 : 0.024));
    const orders = Math.round(clicks * (j ? 0.042 : 0.032));
    return { campaign, offset, clicks, spend, views, orders, revenue: orders * (j ? 27 : 34), reach: Math.round(views * 0.65) };
  })
);
export type Sample = (typeof records)[number];

export function sum(rows: Sample[]) {
  const totals = { clicks: 0, spend: 0, views: 0, orders: 0, revenue: 0, reach: 0 };
  for (const row of rows) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += row[key];
  }
  return { ...totals, ctr: totals.views ? 100 * totals.clicks / totals.views : 0, roas: totals.spend ? totals.revenue / totals.spend : 0 };
}

export function exportReport(rows: Sample[]) {
  const values = rows.map(row => {
    const totals = sum([row]);
    return [row.campaign.name, "Facebook", day(row.offset).toISOString().slice(0, 10), ...metrics.map(key => +totals[key].toFixed(3))];
  });
  const csv = [["Campaign", "Platform", "Date", ...Object.values(labels)], ...values]
    .map(line => line.map(value => '"' + value + '"').join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "adaura-performance.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
