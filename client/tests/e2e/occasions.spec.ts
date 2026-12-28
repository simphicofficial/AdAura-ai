import { expect, test, type APIRequestContext } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-033 to FR-038 on the occasion calendar, against the stub API (business date 20 Oct 2026, Pakistan).
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

async function reset(request: APIRequestContext, data: Record<string, unknown> = {}) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, ...data } });
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await reset(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("the month grid shows today and the occasions on their dates", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  const grid = page.getByRole("table", { name: "October 2026" });
  await expect(grid.locator('[aria-current="date"]')).toContainText("20");
  await expect(grid.getByRole("cell", { name: /^30\b.*Autumn edit launch/ })).toBeVisible();
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(page.getByRole("table", { name: "November 2026" }).getByText("Mehndi showcase")).toBeVisible();
});

test("days remaining and timing advice follow the business date", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  const panel = page.getByRole("region", { name: "Your timing plan" });
  await expect(panel.getByRole("heading", { name: "Autumn edit launch" })).toBeVisible();
  await expect(panel.getByText("In 10 days")).toBeVisible();
  await expect(panel.getByText("Start 20 Oct 2026")).toBeVisible();
  await expect(panel.getByText("4 ads per week")).toBeVisible();
  await expect(panel.getByText("Less time than usual: the plan is shortened.")).toBeVisible();
  await expect(panel.getByText("Warm and considered")).toBeVisible();
  await expect(panel.getByRole("list", { name: "Hashtags" }).getByText("#AutumnEdit")).toBeVisible();
});

test("an estimated lunar date is labelled and can be adjusted within three days", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  await page.getByRole("link", { name: "Eid-ul-Fitr" }).click();
  const panel = page.getByRole("region", { name: "Your timing plan" });
  await expect(panel.getByText("Estimated date. Calculated with the islamic-civil calendar.")).toBeVisible();
  await panel.getByLabel("Planning date").fill("2027-03-11");
  await panel.getByRole("button", { name: "Save date" }).click();
  await expect(panel.getByText("11 Mar 2027").first()).toBeVisible();
  await expect(panel.getByText("Estimated 10 Mar 2027")).toBeVisible();

  await panel.getByLabel("Planning date").fill("2027-03-15");
  await panel.getByRole("button", { name: "Save date" }).click();
  await expect(panel.getByText("A planning date can move at most 3 days from the estimate.").first()).toBeVisible();

  await panel.getByRole("button", { name: "Use the estimate" }).click();
  await expect(panel.getByText("Estimated 10 Mar 2027")).toHaveCount(0);
});

test("the region filter changes the list", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  const ahead = page.getByRole("region", { name: "Looking ahead" });
  await expect(ahead.getByText("Pakistan Day")).toBeVisible();
  await page.getByLabel("Show occasions for").selectOption("IN");
  await expect(ahead.getByText("Winter wedding season")).toBeVisible();
  await expect(ahead.getByText("Pakistan Day")).toHaveCount(0);
});

test("a custom occasion is added and removed", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  await page.getByRole("button", { name: "Add occasion", exact: true }).click();
  const form = page.getByRole("form", { name: "Add occasion" });
  await form.getByLabel("Occasion name").fill("Summer sale");
  await form.getByLabel("Date").fill("2026-10-25");
  await form.getByLabel("Hashtags").fill("#SummerSale");
  await form.getByLabel("Region", { exact: true }).selectOption("PK");
  await form.getByRole("button", { name: "Save occasion" }).click();
  const ahead = page.getByRole("region", { name: "Looking ahead" });
  await expect(ahead.getByRole("link", { name: "Summer sale" })).toBeVisible();
  await expect(page.getByRole("table", { name: "October 2026" }).getByText("Summer sale")).toBeVisible();

  await ahead.getByRole("link", { name: "Summer sale" }).click();
  await page.getByRole("region", { name: "Your timing plan" }).getByRole("button", { name: "Remove occasion" }).click();
  await expect(ahead.getByRole("link", { name: "Summer sale" })).toHaveCount(0);
});

test("a refused custom occasion saves once it is corrected", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  await page.getByRole("button", { name: "Add occasion", exact: true }).click();
  const form = page.getByRole("form", { name: "Add occasion" });
  await form.getByLabel("Occasion name").fill("Bridal week");
  await form.getByLabel("Date").fill("2026-11-10");
  await form.getByLabel("Ends").fill("2026-11-05");
  await form.getByRole("button", { name: "Save occasion" }).click();
  await expect(form.getByText("Choose an end date on or after the start, at most 400 days later.")).toBeVisible();
  await form.getByLabel("Ends").fill("2026-11-15");
  await form.getByRole("button", { name: "Save occasion" }).click();
  await expect(page.getByRole("region", { name: "Looking ahead" }).getByRole("link", { name: "Bridal week" })).toBeVisible();
});

test("Plan this campaign carries the occasion into a new campaign", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  await page.getByRole("link", { name: "Plan this campaign" }).click();
  await expect(page).toHaveURL(/\/campaigns\/new\?occasion=[0-9a-f-]{36}%7C2026$/);
  await expect(page.getByLabel("Occasion", { exact: true })).toContainText("Autumn edit launch · 30 Oct 2026");
});

test("occasions within 14 days carry a reminder note", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  const ahead = page.getByRole("region", { name: "Looking ahead" });
  await expect(ahead.getByRole("listitem").filter({ hasText: "Autumn edit launch" }).getByText("In your reminders")).toBeVisible();
  await expect(ahead.getByRole("listitem").filter({ hasText: "Mehndi showcase" }).getByText("In your reminders")).toHaveCount(0);
});

test("an Owner can change the region and timezone", async ({ page }) => {
  await page.goto(`${origin}/occasions`);
  const settings = page.getByRole("region", { name: "Region and timezone" });
  await settings.getByLabel("Timezone").fill("not a zone");
  await settings.getByRole("button", { name: "Save settings" }).click();
  await expect(settings.getByText("Choose a timezone from the list, such as Asia/Karachi.").first()).toBeVisible();
  await settings.getByLabel("Timezone").fill("Asia/Dhaka");
  await settings.getByRole("button", { name: "Save settings" }).click();
  await expect(settings.getByText("Settings saved.")).toBeVisible();
});

test("a Viewer sees the calendar without Add, Adjust or Remove", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await page.goto(`${origin}/occasions`);
  await expect(page.getByRole("table", { name: "October 2026" })).toBeVisible();
  await expect(page.getByText("Add occasion")).toHaveCount(0);
  await page.getByRole("link", { name: "Eid-ul-Fitr" }).click();
  await expect(page.getByRole("button", { name: "Save date" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Region and timezone" })).toHaveCount(0);
});

test("sample calendar changes stay in the demo and week and agenda can be explored", async ({ page }) => {
  await page.goto(origin + "/occasions?demo=1");
  await page.getByRole("button", { name: "Review", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Reschedule post" });
  await expect(dialog.getByText("Only this demo changes.", { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByLabel("Calendar range").selectOption("Week");
  await expect(page.getByText("All day")).toBeVisible();
  await page.getByLabel("Calendar range").selectOption("Agenda");
  await page.getByLabel("Platform", { exact: true }).selectOption("Instagram");
  await page.getByRole("button", { name: /Autumn edit, Emerald .*Instagram/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Day details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "My calendar" }).click();
  await expect(page.getByRole("region", { name: "Looking ahead" })).toBeVisible();
});
