import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-033 to FR-038 on the occasion calendar, against the stub API (business date 20 Oct 2026, Pakistan).
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

async function reset(request: APIRequestContext, data: Record<string, unknown> = {}) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, ...data } });
}

const grid = (page: Page, month: string) => page.getByRole("table", { name: month });

/** The timing plan opens in the calendar's dialog, from the occasion on the chosen day. */
async function openTiming(page: Page, name: string) {
  await page.getByRole("button", { name: `Timing plan for ${name}` }).click();
  return page.getByRole("region", { name: "Your timing plan" });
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
  await openReady(page, `${origin}/occasions`);
  const grid = page.getByRole("table", { name: "October 2026" });
  await expect(grid.locator('[aria-current="date"]')).toContainText("20");
  await expect(grid.getByRole("cell", { name: /^30\b.*Autumn edit launch/ })).toBeVisible();
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(page.getByRole("table", { name: "November 2026" }).getByText("Mehndi showcase")).toBeVisible();
});

test("days remaining and timing advice follow the business date", async ({ page }) => {
  await openReady(page, `${origin}/occasions`);
  await expect(page.getByText("In 10 days · Start 20 Oct 2026")).toBeVisible();
  const panel = await openTiming(page, "Autumn edit launch");
  await expect(panel.getByRole("heading", { name: "Autumn edit launch" })).toBeVisible();
  await expect(panel.getByText("In 10 days")).toBeVisible();
  await expect(panel.getByText("Start 20 Oct 2026")).toBeVisible();
  await expect(panel.getByText("4 ads per week")).toBeVisible();
  await expect(panel.getByText("Less time than usual: the plan is shortened.")).toBeVisible();
  await expect(panel.getByText("Warm and considered")).toBeVisible();
  await expect(panel.getByRole("list", { name: "Hashtags" }).getByText("#AutumnEdit")).toBeVisible();
});

test("the page ends with the calendar, as in the design", async ({ page }) => {
  await openReady(page, `${origin}/occasions`);
  await expect(grid(page, "October 2026")).toBeVisible();
  for (const name of ["Looking ahead", "Occasion reminders", "Region and timezone", "Your timing plan"])
    await expect(page.getByRole("region", { name })).toHaveCount(0);
});

test("the business's campaigns are on the day they start", async ({ page, request }) => {
  await reset(request, { campaigns: 3 });
  const { campaigns } = await (await request.get(`${stubApi}/v1/campaigns`)).json();
  const campaign = campaigns.find((c: { planned: { starts_on: string } | null }) => c.planned?.starts_on === "2026-10-23");
  await openReady(page, `${origin}/occasions`);
  await grid(page, "October 2026").getByRole("button", { name: `${campaign.name} · Planned` }).click();
  await expect(page.getByRole("heading", { name: "Fri 23 Oct" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open campaign →" })).toHaveAttribute("href", `/campaigns/${campaign.id}`);
  await page.getByLabel("Campaign status").selectOption("Active");
  await expect(grid(page, "October 2026").getByRole("button", { name: /Planned/ })).toHaveCount(0);
});

test("an estimated lunar date is labelled and can be adjusted within three days", async ({ page }) => {
  await openReady(page, `${origin}/occasions?month=2027-03&day=2027-03-10`);
  await expect(page.getByText(/Estimated date$/)).toBeVisible();
  const panel = await openTiming(page, "Eid-ul-Fitr");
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

test("the region filter changes the occasions", async ({ page }) => {
  await openReady(page, `${origin}/occasions?month=2027-03`);
  await expect(grid(page, "March 2027").getByText("Pakistan Day")).toBeVisible();
  await page.getByLabel("Show occasions for").selectOption("IN");
  await expect(page).toHaveURL(/region=IN/);
  await expect(grid(page, "March 2027").getByText("Pakistan Day")).toHaveCount(0);
});

test("a custom occasion is added and removed", async ({ page }) => {
  await openReady(page, `${origin}/occasions`);
  await page.getByRole("button", { name: "Add occasion", exact: true }).click();
  const form = page.getByRole("form", { name: "Add occasion" });
  await form.getByLabel("Occasion name").fill("Summer sale");
  await form.getByLabel("Date").fill("2026-10-25");
  await form.getByLabel("Hashtags").fill("#SummerSale");
  await form.getByLabel("Region", { exact: true }).selectOption("PK");
  await form.getByRole("button", { name: "Save occasion" }).click();
  const added = grid(page, "October 2026").getByRole("button", { name: "Summer sale" });
  await added.click();
  const panel = await openTiming(page, "Summer sale");
  await panel.getByRole("button", { name: "Remove occasion" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(added).toHaveCount(0);
});

test("a refused custom occasion saves once it is corrected", async ({ page }) => {
  await openReady(page, `${origin}/occasions`);
  await page.getByRole("button", { name: "Add occasion", exact: true }).click();
  const form = page.getByRole("form", { name: "Add occasion" });
  await form.getByLabel("Occasion name").fill("Bridal week");
  await form.getByLabel("Date").fill("2026-11-10");
  await form.getByLabel("Ends").fill("2026-11-05");
  await form.getByRole("button", { name: "Save occasion" }).click();
  await expect(form.getByText("Choose an end date on or after the start, at most 400 days later.")).toBeVisible();
  await form.getByLabel("Ends").fill("2026-11-15");
  await form.getByRole("button", { name: "Save occasion" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(grid(page, "November 2026").getByRole("button", { name: "Bridal week" })).toBeVisible();
});

test("Plan a campaign carries the occasion into a new campaign", async ({ page }) => {
  await openReady(page, `${origin}/occasions`);
  await page.getByRole("link", { name: "Plan a campaign →" }).click();
  await expect(page).toHaveURL(/\/campaigns\/new\?occasion=[0-9a-f-]{36}%7C2026$/);
  await expect(page.getByLabel("Occasion")).toHaveValue("Autumn edit launch");
});

test("the calendar follows the time zone saved in Settings", async ({ page }) => {
  await openReady(page, `${origin}/organization?tab=general`);
  await page.getByLabel("Time zone").selectOption("Asia/Dhaka");
  await page.getByRole("button", { name: "Save changes" }).first().click();
  await expect(page.getByText("Business settings saved.")).toBeVisible();
  await openReady(page, `${origin}/occasions`);
  await expect(page.getByText("Asia/Dhaka")).toBeVisible();
});

test("a Viewer sees the calendar without Add, Adjust or Remove", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await openReady(page, `${origin}/occasions?month=2027-03&day=2027-03-10`);
  await expect(page.getByText("Add occasion")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Plan a campaign →" })).toHaveCount(0);
  const panel = await openTiming(page, "Eid-ul-Fitr");
  await expect(panel.getByText("Estimated date. Calculated with the islamic-civil calendar.")).toBeVisible();
  await expect(panel.getByRole("button")).toHaveCount(0);
});

test("sample calendar changes stay in the demo and week and agenda can be explored", async ({ page }) => {
  await openReady(page, origin + "/occasions?demo=1");
  await page.getByRole("button", { name: "Review", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Reschedule post" });
  await expect(dialog.getByText("Only this demo changes.", { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByLabel("Calendar range").selectOption("Week");
  await expect(page.getByText("All day")).toBeVisible();
  await page.getByLabel("Calendar range").selectOption("Agenda");
  await expect(page.locator("main")).not.toContainText(/instagram/i);
  await page.getByRole("button", { name: /Autumn edit, Emerald .*Facebook/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Day details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "My calendar" }).click();
  await expect(grid(page, "October 2026")).toBeVisible();
});
