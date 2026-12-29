import type { components } from "@/server/api-schema";

export type Notification = components["schemas"]["NotificationOut"];

/** How many of the newest notifications the Inbox reads. */
export const INBOX_SIZE = 50;

export const categories = ["All", "Approvals", "Results", "Schedule", "Account"] as const;
export const days = ["Today", "Yesterday", "Earlier"] as const;

/** One notification as the Inbox shows it. */
export type Notice = {
  id: string;
  category: (typeof categories)[number];
  glyph: "check" | "date" | "image" | "bolt";
  group: (typeof days)[number];
  title: string;
  subject: string;
  body: string;
  time: string;
  received: string;
  href: string;
  action: string;
  unread: boolean;
};

type Look = Pick<Notice, "category" | "glyph" | "subject" | "href" | "action">;

/** By the API's kind of notification. A new kind works without an entry here, in the look of `other`. */
const looks: Record<string, Look> = {
  occasion_upcoming: { category: "Schedule", glyph: "date", subject: "Occasion reminder", href: "/occasions", action: "Open calendar" },
  content_reviewed: { category: "Approvals", glyph: "check", subject: "Ad review", href: "/campaigns", action: "View campaigns" },
  "job.succeeded": { category: "Results", glyph: "image", subject: "Ready", href: "/campaigns", action: "View campaigns" },
  "job.failed": { category: "Results", glyph: "image", subject: "Not finished", href: "/campaigns", action: "View campaigns" },
};
const other: Look = { category: "Account", glyph: "bolt", subject: "Your workspace", href: "/desk", action: "Open overview" };

/** Links from the API stay inside AdAura. */
const inside = (link: string | null) => (link && /^\/(?!\/)/.test(link) ? link : null);

/** Groups and dates follow the business's time zone, not the server's or the browser's. */
export function toNotices(found: Notification[], timeZone: string, now = new Date()): Notice[] {
  const text = (options: Intl.DateTimeFormatOptions, at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone, ...options }).format(at);
  const dayOf = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
  const clock = (at: Date) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
  const today = dayOf(now);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  return found.map((each) => {
    const at = new Date(each.created_at);
    const day = dayOf(at);
    const group = day >= today ? "Today" : day === yesterday ? "Yesterday" : "Earlier";
    const look = looks[each.kind] ?? other;
    return {
      ...look,
      id: each.id,
      group,
      title: each.title,
      body: each.body ?? "",
      time: group === "Earlier" ? text({ day: "numeric", month: "short" }, at) : clock(at),
      received: `${text({ day: "numeric", month: "short", year: "numeric" }, at)}, ${clock(at)}`,
      href: inside(each.link) ?? look.href,
      unread: each.read_at === null,
    };
  });
}
