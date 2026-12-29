import type { OccurrenceOut } from "@/features/shared/api-types";
import { monthCells } from "./month";

/** An occasion on its date; the demo's have no timing plan behind them. */
export type EventDay = { id: string; name: string; date: string; occasion?: OccurrenceOut };
export type Post = {
  id: string;
  name: string;
  product: string;
  /** A campaign without a picture yet shows its first letter. */
  image?: string;
  date: string;
  /** Only the demo's posts have a time; a campaign is shown on the day it starts. */
  time?: string;
  status: string;
};

export const refOf = (o: OccurrenceOut) => `${o.occasion_id}|${o.occurrence}`;

export function kindLabel(o: OccurrenceOut): string {
  switch (o.source) {
    case "custom":
      return "Your custom occasion";
    case "estimate":
      return "Lunar occasion · estimated date";
    case "override":
      return "Lunar occasion · your planning date";
    case "season":
      return "Seasonal";
    default:
      return "Fixed date";
  }
}

export function offset(date: string, days: number) {
  const d = new Date(date + "T12:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function nice(date: string) {
  return new Date(date + "T12:00Z").toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
  });
}

export function weekOf(date: string) {
  const start = offset(date, -((new Date(date + "T12:00Z").getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => offset(start, i));
}

// Demo posts are isolated from the business calendar and never sent to a provider.
export function samplePosts(today: string): Post[] {
  const samples = [
    { name: "Autumn edit, Emerald", product: "Embroidered chiffon", image: "/sample/studio.webp" },
    { name: "Winter textures", product: "Embroidered velvet", image: "/sample/midnight.png" },
  ];
  return [-1, 1, 3, 5, 7, 9].flatMap((delta, index) => samples.map((item, i): Post => ({
    ...item, id: index + "-" + i, date: offset(today, delta),
    time: index % 2 ? "19:00" : "11:00",
    status: delta < 0 ? "Posted" : "Scheduled",
  })));
}

export function holidays(month: string, region: string): EventDay[] {
  const [suffix, name] = region === "PK" ? ["12-25", "Quaid-e-Azam Day"] :
    region === "IN" ? ["01-26", "Republic Day"] : ["12-16", "Victory Day"];
  return monthCells(month).flatMap(({ date }) => {
    if (date.endsWith(suffix)) return [{ id: date, date, name }];
    if (date.endsWith("01-01")) return [{ id: date, date, name: "New Year" }];
    return [];
  });
}

export function suggestions(posts: Post[], visible: Post[]) {
  const used = new Set<string>();
  const tips = [];
  for (const post of visible) {
    const key = post.date + post.time;
    if (post.status !== "Scheduled" || used.has(key)) continue;
    const sameDay = posts.filter(p => p.date === post.date);
    const time = ["13:00", "18:00", "10:00"].find(t => !sameDay.some(p => p.time === t));
    if (time) {
      used.add(key);
      tips.push({ post, time, conflict: sameDay.filter(p => p.time === post.time).length > 1 });
    }
  }
  return tips.sort((a,b) => Number(b.conflict) - Number(a.conflict)).slice(0, 3);
}
