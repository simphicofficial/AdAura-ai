import { monthCells } from "./month";

export type EventDay = { id: string; name: string; date: string };
export type Post = {
  id: string;
  name: string;
  product: string;
  image: string;
  date: string;
  platform: "Facebook" | "Instagram";
  time: string;
  status: "Posted" | "Scheduled";
};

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
    platform: index % 2 ? "Instagram" : "Facebook", time: index % 2 ? "19:00" : "11:00",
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
    const key = post.date + post.time + post.platform;
    if (post.status !== "Scheduled" || used.has(key)) continue;
    const options = post.platform === "Instagram" ? ["20:00", "18:30", "12:30"] : ["13:00", "18:00", "10:00"];
    const sameDay = posts.filter(p => p.date === post.date && p.platform === post.platform);
    const time = options.find(t => !sameDay.some(p => p.time === t));
    if (time) {
      used.add(key);
      tips.push({ post, time, conflict: sameDay.filter(p => p.time === post.time).length > 1 });
    }
  }
  return tips.sort((a,b) => Number(b.conflict) - Number(a.conflict)).slice(0, 3);
}
