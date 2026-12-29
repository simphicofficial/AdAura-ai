import type { Post } from "@/features/campaigns/campaign-local";

/** The prototype's posting planner (publish-views.js), in Pakistan time. It runs in the browser and sends nothing. */

export const offers = [
  { name: "Balanced", text: "Spread posts evenly across the week.", frequency: 3 },
  { name: "Discovery", text: "Reach new shoppers with a higher cadence.", frequency: 5 },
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
const order = [2, 4, 6, 1, 3, 5, 0];

export type Settings = { start: string; end: string; total: number; frequency: number; now: boolean };

/** Spreads the posts over every week and the whole budget over the posts, to the last whole dollar. */
export function buildPosts({ start, end, total, frequency, now }: Settings): { posts: Post[] } | { error: string } {
  const span = daysBetween(start, end);
  const whole = [total, frequency].every(Number.isInteger);
  if (!whole || total < 1 || frequency < 1 || frequency > 7 || start <= today() || !(span >= 1 && span <= 365))
    return { error: "Check the budget, frequency and dates. The first scheduled day must be after today." };
  const slots: Post[] = [];
  for (let offset = 0; offset < span; offset += 7) {
    const week = Array.from({ length: Math.min(7, span - offset) }, (_, i) => addDays(start, offset + i));
    const wanted = Math.min(week.length, Math.ceil((week.length * frequency) / 7));
    const best = week.sort((a, b) => order.indexOf(weekday(a)) - order.indexOf(weekday(b))).slice(0, wanted);
    for (const date of best.sort()) slots.push({ id: date, date, time: [0, 6].includes(weekday(date)) ? "11:00" : "18:00", amount: 0, state: "Planned" });
  }
  if (now) Object.assign(slots[0], { date: today(), time: clock().slice(11), now: true });
  if (total < slots.length) return { error: "Increase the budget or reduce the frequency. The budget is too small for this many posts." };
  return { posts: slots.map((post, i) => ({ ...post, amount: Math.floor(total / slots.length) + (i < total % slots.length ? 1 : 0) })) };
}

/** "Tue, Thu at 18:00", one line for each time. */
export function timesOf(posts: Post[]): string[] {
  const planned = posts.filter((post) => !post.now);
  return [...new Set(planned.map((post) => post.time))].sort().map((time) => {
    const days = new Set(planned.filter((post) => post.time === time).map((post) => new Date(`${post.date}T12:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })));
    return `${[...days].join(", ")} at ${time}`;
  });
}

export const sum = (posts: Post[]) => posts.reduce((total, post) => total + post.amount, 0);
