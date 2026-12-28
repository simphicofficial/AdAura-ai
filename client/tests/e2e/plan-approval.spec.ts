import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { choose } from "./support/select";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-025 to FR-030: the expanded plan and the G1 decision, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";
let id = "";

async function reset(request: APIRequestContext, data: Record<string, unknown> = {}) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3, ...data } });
  const stub = await (await request.get(`${stubApi}/__stub/campaigns`)).json();
  id = stub.campaigns.find((c: { name: string }) => c.name === "Autumn edit · Emerald").id;
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await reset(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

const decision = (page: Page) => page.getByRole("region", { name: "Plan decision" });
const timeline = (page: Page) => page.getByRole("region", { name: "Campaign timeline" });
const budget = (page: Page) => page.getByRole("region", { name: "Budget allocation" });
const dialog = (page: Page) => page.getByRole("dialog");
const stored = async (request: APIRequestContext) => (await request.get(`${stubApi}/v1/campaigns/${id}/plans`)).json();

/** Approving is two steps: the button, then the confirmation. */
async function approve(page: Page) {
  await decision(page).getByRole("button", { name: "Approve plan" }).click();
  await dialog(page).getByRole("button", { name: "Approve plan" }).click();
}

test("the plan shows its idea, schedule, budget, audience and the brand version it used", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(page.getByText("Version 1, drafted")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Introduce the autumn edit with quiet confidence." })).toBeVisible();
  await expect(timeline(page).getByText("23 Oct – 6 Nov 2026")).toBeVisible();
  await expect(timeline(page).getByText("Phase 01 / 23 Oct – 26 Oct")).toBeVisible();
  await expect(timeline(page).getByText("3 ads per week · PKR 24,000")).toBeVisible();
  await expect(budget(page).getByText("PKR 60,000")).toBeVisible();
  await expect(budget(page).getByText("PKR 4,000 daily average")).toBeVisible();
  const audience = page.getByRole("region", { name: "Audience and placement" });
  await expect(audience.getByText("Facebook Feed · single image")).toBeVisible();
  await expect(audience.getByText("Brand profile")).toBeVisible();
  await expect(audience.getByText("Version 1", { exact: true })).toBeVisible();
});

test("choosing a phase shows it in the timeline and in the budget", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(budget(page).getByText("40%")).toBeVisible();
  await budget(page).getByRole("button", { name: /Bring the details closer/ }).click();
  await expect(timeline(page).getByText("Phase 02 / 27 Oct – 31 Oct")).toBeVisible();
  await expect(timeline(page).getByText("Fabric and embroidery.")).toBeVisible();
  await expect(budget(page).getByText("35%")).toBeVisible();
  await expect(budget(page).getByText("Phase 2")).toBeVisible();
  await timeline(page).getByRole("button", { name: /Mark the launch moment/ }).click();
  await expect(budget(page).getByText("25%")).toBeVisible();
});

test("approving asks first, records G1 and moves on", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await decision(page).getByRole("button", { name: "Approve plan" }).click();
  await expect(dialog(page).getByText("does not publish anything or spend your ad budget")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await stored(request)).decisions).toHaveLength(0);

  await approve(page);
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}\\?approved=1$`));
  await expect(page.getByText("Plan approved.")).toBeVisible();

  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(decision(page).getByRole("heading", { name: "Plan approved" })).toBeVisible();
  await expect(decision(page).getByRole("link", { name: "Continue to photos" })).toHaveAttribute("href", `/campaigns/${id}/products`);
  await expect(page.getByRole("button", { name: "Edit plan" })).toHaveCount(0);
});

test("approving an outdated version shows the reload message", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await request.post(`${stubApi}/__stub/edit-plan-elsewhere`, { data: { campaignId: id } });
  await approve(page);
  await expect(page.getByText("The plan changed since you loaded it. Reload and review it again.")).toBeVisible();
  await page.getByRole("link", { name: "Load the latest plan" }).click();
  await expect(page.getByText("Version 2, edited")).toBeVisible();
  expect((await stored(request)).decisions).toHaveLength(0);
});

test("asking for a new draft names its cost, drafts a version and lists the history", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await decision(page).getByRole("button", { name: "Ask for a new draft" }).click();
  await expect(dialog(page).getByText("1 credit")).toHaveCount(2);
  await dialog(page).getByLabel("What should change?").fill("Use a bolder tone for the launch week.");
  await dialog(page).getByRole("button", { name: /^Draft again/ }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}\\?job=`));
  await expect(page.getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(page.getByText("Version 2, drafted")).toBeVisible();
  const history = page.getByRole("region", { name: "Versions" });
  await expect(history.getByRole("link", { name: "Version 1" })).toBeVisible();
  await expect(history.getByText("Changes requested")).toBeVisible();
  await expect(history.getByText("Use a bolder tone for the launch week.")).toBeVisible();
});

test("editing the plan keeps the phases in step with its dates and budget", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await decision(page).getByRole("button", { name: "Edit plan" }).click();
  const totals = dialog(page).getByRole("status");
  await expect(totals).toContainText("PKR 60,000");
  await expect(totals).toContainText("Every day and the whole budget are covered.");

  await dialog(page).getByLabel("End date").fill("2026-11-11");
  await dialog(page).getByLabel("Total budget (PKR)").fill("100000");
  await expect(totals).toContainText("20 days");
  await expect(totals).toContainText("PKR 100,000");
  await expect(totals).toContainText("PKR 40,000 is not in a phase yet.");
  await expect(totals).toContainText("The phases do not cover every campaign day.");

  await dialog(page).getByRole("button", { name: "Fit phases to dates and budget" }).click();
  await expect(totals).toContainText("Every day and the whole budget are covered.");
  await expect(dialog(page).getByRole("group", { name: "Phase 1" }).getByLabel("Phase budget")).toHaveValue("40000");
  await expect(dialog(page).getByRole("group", { name: "Phase 3" }).getByLabel("Phase end")).toHaveValue("2026-11-11");
  await dialog(page).getByRole("button", { name: "Save plan" }).click();

  await expect(page.getByText("Version 2, edited")).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await expect(budget(page).getByText("PKR 100,000")).toBeVisible();
  const saved = await (await request.get(`${stubApi}/v1/campaigns/${id}/plans/2`)).json();
  expect(saved.brief.phases.map((p: { allocation_minor: number }) => p.allocation_minor)).toEqual([4_000_000, 3_500_000, 2_500_000]);
});

test("a daily budget counts every campaign day while editing", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await decision(page).getByRole("button", { name: "Edit plan" }).click();
  await choose(dialog(page).getByLabel("Budget type"), "Daily");
  await dialog(page).getByLabel(/^Budget per day/).fill("3000");
  await expect(dialog(page).getByRole("status")).toContainText("PKR 45,000");
  await expect(dialog(page).getByRole("status")).toContainText("The phases hold PKR 15,000 too much.");
});

test("saving without a change closes the editor and keeps the version", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await decision(page).getByRole("button", { name: "Edit plan" }).click();
  await dialog(page).getByRole("button", { name: "Save plan" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await stored(request)).versions).toHaveLength(1);
  await expect(decision(page).getByRole("button", { name: "Approve plan" })).toBeEnabled();
});

test("cancelling an edit changes nothing", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await decision(page).getByRole("button", { name: "Edit plan" }).click();
  await dialog(page).getByLabel("Tone").fill("Loud");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(decision(page).getByRole("button", { name: "Edit plan" })).toBeFocused();
  expect((await stored(request)).versions).toHaveLength(1);
});

test("an earlier version is shown read-only", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/edit-plan-elsewhere`, { data: { campaignId: id } });
  await page.goto(`${origin}/campaigns/${id}/plan?version=1`);
  await expect(page.getByText("This is an earlier version.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve plan" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit plan" })).toHaveCount(0);
});

test("a Viewer sees the plan but no decision buttons", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(page.getByText("Only an Owner or Editor can approve this plan.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve plan" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit plan" })).toHaveCount(0);
});
