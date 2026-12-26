import { expect, test, type APIRequestContext } from "@playwright/test";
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

test("the plan shows audience, schedule, budget, placement and the brand version it used", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(page.getByRole("heading", { name: "Audience and placement" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Timing and narrative" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Budget", exact: true })).toBeVisible();
  await expect(page.getByText("Facebook Feed · single image")).toBeVisible();
  await expect(page.getByText("23 Oct 2026 · Introduce the collection")).toBeVisible();
  await expect(page.getByText("3 ads per week").first()).toBeVisible();
  await expect(page.getByText("PKR 60,000").first()).toBeVisible();
  await expect(page.getByText("Brand version v1")).toBeVisible();
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
});

test("approving the shown version records G1 and moves on", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await page.getByRole("button", { name: "Approve plan" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}\\?approved=1$`));
  await expect(page.getByText("Plan approved.")).toBeVisible();
  await expect(page.getByText("Upload your product images and choose the main one. Then choose a model, generate a fitting and accept it, then generate the visuals and text.")).toBeVisible();
});

test("approving an outdated version shows the reload message", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await request.post(`${stubApi}/__stub/edit-plan-elsewhere`, { data: { campaignId: id } });
  await page.getByRole("button", { name: "Approve plan" }).click();
  await expect(page.getByText("The plan changed since you loaded it. Reload and review it again.")).toBeVisible();
  await page.getByRole("link", { name: "Load the latest plan" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  const plans = await (await request.get(`${stubApi}/v1/campaigns/${id}/plans`)).json();
  expect(plans.decisions).toHaveLength(0);
});

test("asking for changes drafts a new version and lists the history", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await page.getByText("Ask for changes").click();
  await page.getByLabel("What should change?").fill("Use a bolder tone for the launch week.");
  await page.getByRole("button", { name: "Ask for a new draft" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}\\?job=`));
  await expect(page.getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  const history = page.getByRole("region", { name: "Plan history" });
  await expect(history.getByText("Version 1")).toBeVisible();
  await expect(history.getByText("Changes requested")).toBeVisible();
  await expect(history.getByText("Use a bolder tone for the launch week.")).toBeVisible();
});

test("an earlier version is shown read-only", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/edit-plan-elsewhere`, { data: { campaignId: id } });
  await page.goto(`${origin}/campaigns/${id}/plan?version=1`);
  await expect(page.getByText("This is an earlier version.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve plan" })).toHaveCount(0);
});

test("a Viewer sees the plan but no decision buttons", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await expect(page.getByText("Only an Owner or Editor can approve this plan.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve plan" })).toHaveCount(0);
});
