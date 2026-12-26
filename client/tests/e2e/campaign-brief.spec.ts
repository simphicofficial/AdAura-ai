import { expect, test, type APIRequestContext } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose } from "./support/select";

// FR-025 to FR-032 and FR-095 on the campaign brief, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

async function reset(request: APIRequestContext, data: Record<string, unknown> = {}) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3, ...data } });
}

async function campaignId(request: APIRequestContext, name: string): Promise<string> {
  const stub = await (await request.get(`${stubApi}/__stub/campaigns`)).json();
  return stub.campaigns.find((c: { name: string }) => c.name === name).id;
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await reset(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("the guide shows each stage, what it needs and the next action", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  const steps = page.getByRole("list", { name: "Campaign steps" });
  await expect(steps.getByRole("listitem")).toHaveCount(6);
  // A created campaign has its brief; the API makes "Plan" the current stage.
  const current = steps.locator('[aria-current="step"]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText("Plan");
  await expect(steps.getByRole("listitem").filter({ hasText: "Campaign brief" })).toContainText("(done)");
  await expect(steps.getByText("Approve the plan")).toBeVisible();
  await expect(page.getByText("Generate a plan.")).toBeVisible();
  await expect(page.getByText("Your brand is already here.")).toBeVisible();
});

test("drafting a plan shows progress and then the editable proposal", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  await choose(panel.getByLabel("Occasion"), "Autumn edit launch · 30 Oct 2026");
  await panel.getByLabel("Start date").fill("2026-10-23");
  await panel.getByLabel("Budget", { exact: true }).fill("60000");
  await panel.getByLabel("Lifetime budget").check();
  await panel.getByRole("button", { name: "Draft the plan" }).click();
  await expect(page.getByText("Drafting your plan…")).toBeVisible();
  await expect(panel.getByText("PKR 60,000")).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText("Facebook Feed · single image")).toBeVisible();
  await expect(panel.getByLabel("Audience")).toHaveValue("Women 22–45 · Pakistan");
  await expect(panel.getByLabel("Hashtags")).toHaveValue(/#AutumnEdit/);
  await expect(panel.getByRole("group", { name: "Phase 1" })).toBeVisible();
});

test("editing the proposal saves a new version and opens the plan review", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await openReady(page, `${origin}/campaigns/${id}`);
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  await panel.getByLabel("Audience").fill("Women 25–40 · Lahore and Karachi");
  const first = panel.getByRole("group", { name: "Phase 1" }).getByLabel("Phase budget");
  const second = panel.getByRole("group", { name: "Phase 2" }).getByLabel("Phase budget");
  await first.fill(String(Number(await first.inputValue()) + 1000));
  await second.fill(String(Number(await second.inputValue()) - 1000));
  await panel.getByRole("button", { name: "Save and review plan" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/plan$`));
  const plans = await (await request.get(`${stubApi}/v1/campaigns/${id}/plans`)).json();
  expect(plans.versions[0].version).toBe(2);
});

test("phase budgets that do not add up are refused with the reason", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Autumn edit · Emerald")}`);
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  const first = panel.getByRole("group", { name: "Phase 1" }).getByLabel("Phase budget");
  await first.fill(String(Number(await first.inputValue()) + 5000));
  await panel.getByRole("button", { name: "Save and review plan" }).click();
  await expect(panel.getByText("The phase budgets must add up to the total budget.")).toBeVisible();
  await expect(panel.getByLabel("Audience")).toHaveValue("Women 22–45 · Pakistan");
});

test("a failed draft offers another attempt", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/fail-next-plan`);
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  await panel.getByRole("button", { name: "Draft the plan" }).click();
  await expect(panel.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText("The planner did not answer in time. No credit was used.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Draft the plan again" })).toBeVisible();
});

test("a failed redraft after asking for changes says why and keeps the last plan", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await request.post(`${stubApi}/__stub/fail-next-plan`);
  await openReady(page, `${origin}/campaigns/${id}/plan`);
  await page.getByText("Ask for changes").click();
  await page.getByLabel("What should change?").fill("Use a bolder tone.");
  await page.getByRole("button", { name: "Ask for a new draft" }).click();
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  await expect(panel.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText("The planner did not answer in time. No credit was used.")).toBeVisible();
  await expect(panel.getByLabel("Audience")).toHaveValue("Women 22–45 · Pakistan");
});

test("a proposal whose phase budgets are not whole units saves an edit", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await request.post(`${stubApi}/__stub/uneven-plan`, { data: { campaignId: id } });
  await openReady(page, `${origin}/campaigns/${id}`);
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  await panel.getByLabel("Tone").fill("Calm and assured");
  await panel.getByRole("button", { name: "Save and review plan" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/plan$`));
});

test("a daily budget is labelled per day and its plan saves an edit", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  await panel.getByLabel("Budget", { exact: true }).fill("2000");
  await panel.getByLabel("Daily budget").check();
  await panel.getByRole("button", { name: "Draft the plan" }).click();
  await expect(panel.getByLabel("Budget per day (PKR)")).toHaveValue("2000", { timeout: 20_000 });
  await panel.getByLabel("Tone").fill("Calm and assured");
  await panel.getByRole("button", { name: "Save and review plan" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/plan$`));
});

test("changing the product after approval asks for a new plan", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Winter textures")}`);
  await expect(page.getByRole("link", { name: "View the approved plan" })).toBeVisible();
  await page.getByLabel("Product or collection").fill("Pashmina shawls");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(
    page.getByText("The plan approval was withdrawn because the campaign changed. Draft or review the plan again."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Draft the plan" })).toBeVisible();
});

test("an unknown campaign id shows not found", async ({ page }) => {
  await page.goto(`${origin}/campaigns/00000000-0000-4000-8000-000000000000`);
  await expect(page.getByRole("heading", { name: "Campaign not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Campaign desk" })).toHaveAttribute("href", "/desk");
});

test("a Viewer sees the brief and proposal without inputs", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Autumn edit · Emerald")}`);
  await expect(page.getByRole("region", { name: "Your proposed campaign" }).getByText("Women 22–45 · Pakistan")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save details" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save and review plan" })).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
});
