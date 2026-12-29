import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { clerkTestsEnabled } from "./support/identity";
import { signInAsOwner } from "./support/creative-page";
import { control, origin } from "./support/plan-page";

// The Inbox against the stub API: a member's own notifications and the sidebar's count (FR-126).
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const HOUR = 3_600_000;
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * HOUR).toISOString();
const notice = (n: number, kind: string, title: string, body: string | null, hoursAgo: number, more = {}) =>
  ({ id: id(n), kind, title, body, link: null, job_id: null, created_at: at(hoursAgo), read_at: null, ...more });

const list = () => [
  notice(1, "job.succeeded", "Your campaign plan is ready", null, 0),
  notice(2, "content_reviewed", "Your ad content was reviewed", "3 reviewed.", 0),
  notice(3, "occasion_upcoming", "Winter weddings start soon", "Plan a campaign this week.", 0, { link: "/occasions?occasion=wedding&occurrence=2026" }),
  notice(4, "job.failed", "Your photo could not be used", "The file is damaged.", 24 * 9, { read_at: at(24 * 8) }),
  notice(5, "something.new", "A new kind of update", null, 24 * 9, { link: "https://evil.example/", read_at: at(24 * 8) }),
];

const seed = (request: APIRequestContext, data: Record<string, unknown> = {}) => control(request, "notifications", { notifications: list(), ...data });
const events = (page: Page) => page.locator(".ix-event");
const inSidebar = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Inbox/ });

test.beforeEach(async ({ page, request }) => {
  await signInAsOwner(page, request);
  await seed(request);
  await page.goto(`${origin}/notifications`);
});

test.afterAll(({ request }) => control(request, "notifications", {}));

test("the inbox shows the member's own updates, by day and kind", async ({ page }) => {
  await expect(events(page)).toHaveCount(5);
  await expect(inSidebar(page)).toContainText("3 unread");
  await expect(page.getByText("Notifications · 3 unread")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Earlier" })).toBeVisible();
  await page.getByRole("button", { name: /^Schedule/ }).click();
  await expect(events(page)).toHaveCount(1);
  await events(page).first().click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Open calendar" })).toHaveAttribute("href", "/occasions?occasion=wedding&occurrence=2026");
});

test("opening an update marks it as read here and in the sidebar, and it stays read", async ({ page }) => {
  const unread = page.getByRole("button", { name: "Unread", exact: true });
  await unread.click();
  await expect(events(page)).toHaveCount(3);
  await events(page).first().press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(unread).toBeFocused();
  await expect(events(page)).toHaveCount(2);
  await expect(inSidebar(page)).toContainText("2 unread");
  await page.reload();
  await expect(inSidebar(page)).toContainText("2 unread");

  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByText("Notifications · 0 unread")).toBeVisible();
  await expect(inSidebar(page)).not.toContainText("unread");
  await page.reload();
  await expect(page.getByRole("button", { name: "Mark all read" })).toBeDisabled();
});

test("an update that could not be saved goes back to unread with the reason", async ({ page, request }) => {
  await seed(request, { failures: 1 });
  await page.reload();
  await events(page).first().click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("This service is not available. Try again.")).toBeVisible();
  await expect(page.getByText("Notifications · 3 unread")).toBeVisible();
});

test("a link from the API cannot lead outside AdAura, and an unknown kind still shows", async ({ page }) => {
  await page.getByRole("searchbox").fill("new kind");
  await events(page).first().click();
  await expect(page.getByRole("dialog").getByRole("link")).toHaveAttribute("href", "/desk");
});

test("an empty inbox says what will appear in it", async ({ page, request }) => {
  await seed(request, { notifications: [] });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
  await page.getByRole("link", { name: /Choose which emails you get/ }).click();
  await expect(page.getByRole("switch", { name: "Occasions coming up" })).toBeVisible();
});
