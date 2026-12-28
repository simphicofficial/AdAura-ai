import type { Channel, Post } from "@/features/campaigns/campaign-local";

/** The prototype's posting planner (publish-views.js), in Pakistan time. It runs in the browser and sends nothing. */

export const channels: Channel[] = ["Facebook", "Instagram"];
export const offers = [
  { name: "Balanced", text: "Spread posts evenly across the week.", frequency: 3, share: 50 },
  { name: "Discovery", text: "Prioritise Instagram with a higher cadence.", frequency: 5, share: 35 },
];

export const clock = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 16);
export const today = () => clock().slice(0, 10);

export function addDays(iso: string, days: number): string {
  const day = new Date(`${iso}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

const weekday = (iso: string) => new Date(`${iso}T12:00Z`).getUTCDay();
/** The days that tend to do best come first, so that fewer posts still land on them. */
const order: Record<Channel, number[]> = { Facebook: [2, 4, 6, 1, 3, 5, 0], Instagram: [3, 5, 0, 2, 6, 4, 1] };

export type Settings = { start: string; end: string; total: number; frequency: number; share: number; channels: Channel[]; now: boolean };

/** Spreads the posts over every week and the whole budget over the posts, to the last rupee. */
export function buildPosts({ start, end, total, frequency, share, channels: chosen, now }: Settings): { posts: Post[] } | { error: string } {
  const span = daysBetween(start, end);
  const whole = [total, frequency, share].every(Number.isInteger);
  if (!whole || total < 1 || frequency < 1 || frequency > 7 || share < 1 || share > 99 || start <= today() || !(span >= 1 && span <= 365))
    return { error: "Check the budget, frequency and dates. The first scheduled day must be after today." };
  const facebook = Math.round((total * (chosen.length === 2 ? share : chosen[0] === "Facebook" ? 100 : 0)) / 100);
  const posts: Post[] = [];
  for (const platform of chosen) {
    const slots: Post[] = [];
    for (let offset = 0; offset < span; offset += 7) {
      const week = Array.from({ length: Math.min(7, span - offset) }, (_, i) => addDays(start, offset + i));
      const wanted = Math.min(week.length, Math.ceil((week.length * frequency) / 7));
      const best = week.sort((a, b) => order[platform].indexOf(weekday(a)) - order[platform].indexOf(weekday(b))).slice(0, wanted);
      for (const date of best.sort()) {
        const weekend = [0, 6].includes(weekday(date));
        const time = platform === "Facebook" ? (weekend ? "11:00" : "18:00") : weekend ? "19:00" : "20:00";
        slots.push({ id: `${platform}-${date}`, platform, date, time, amount: 0, state: "Planned" });
      }
    }
    if (platform === "Facebook" && now) Object.assign(slots[0], { date: today(), time: clock().slice(11), now: true });
    const spend = platform === "Facebook" ? facebook : total - facebook;
    if (spend < slots.length) return { error: "Increase the budget or reduce the frequency. Each post needs at least PKR 1." };
    slots.forEach((post, i) => posts.push({ ...post, amount: Math.floor(spend / slots.length) + (i < spend % slots.length ? 1 : 0) }));
  }
  return { posts };
}

/** "Facebook · Tue, Thu at 18:00", one line for each time. */
export function timesOf(posts: Post[]): string[] {
  return channels.flatMap((platform) => {
    const slots = posts.filter((post) => post.platform === platform && !post.now);
    return [...new Set(slots.map((post) => post.time))].sort().map((time) => {
      const days = new Set(slots.filter((post) => post.time === time).map((post) => new Date(`${post.date}T12:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })));
      return `${platform} · ${[...days].join(", ")} at ${time}`;
    });
  });
}

export const sum = (posts: Post[]) => posts.reduce((total, post) => total + post.amount, 0);
export const validHandle = (handle: string) => /^@?[\w.]+$/.test(handle.trim());
