import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose } from "./support/select";

// FR-024, FR-025 and FR-032 (the new campaign brief) with the FR-017 gate, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

async function reset(request: APIRequestContext, data: Record<string, unknown>) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, ...data } });
}
const stubState = async (request: APIRequestContext) =>
  (await (await request.get(`${stubApi}/__stub/campaigns`)).json()) as {
    count: number;
    campaigns: { name: string; stage: string; objective: string; presentation_mode: string }[];
    planStarts: Record<string, unknown>[];
  };

const save = (page: Page) => page.getByRole("button", { name: "Save draft" }).last();
const draftPlan = (page: Page) => page.getByRole("button", { name: /^Draft plan/ });
const summary = (page: Page) => page.getByRole("complementary", { name: "Live brief" });
const radio = (page: Page, name: string) => page.getByRole("radio", { name: new RegExp(`^${name}`) });

/** The required fields, filled in. */
async function brief(page: Page, name: string) {
  await page.getByLabel("Campaign name").fill(name);
  await page.getByLabel("Product or collection").fill("Velvet shawls");
  await radio(page, "Sales").check();
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await reset(request, { campaigns: 3 });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("fast launch prefills from the last campaign and says where each value came from", async ({ page }) => {
  await page.goto(`${origin}/campaigns/new`);
  await expect(page.getByRole("heading", { level: 1, name: "New campaign." })).toBeVisible();
  await expect(page.getByLabel("Product or collection")).toHaveValue("Embroidered chiffon · Emerald");
  await expect(radio(page, "Traffic")).toBeChecked();
  await expect(page.getByText("From your last campaign").first()).toBeVisible();
  await expect(summary(page)).toContainText("Facebook Feed · single image");
});

test("with no history the form still opens with brand values", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  for (const goal of ["Sales", "Traffic", "Engagement", "Awareness"]) await expect(radio(page, goal)).not.toBeChecked();
  await expect(radio(page, "On a model")).toBeChecked();
  await expect(page.getByText("From your brand profile")).toBeVisible();
  await expect(page.getByText("From your last campaign")).toHaveCount(0);
  // The API has two presentations; Lifestyle is a brand picture style only, so it is not offered here.
  await expect(page.getByRole("radio", { name: /Lifestyle/ })).toHaveCount(0);
});

test("the live summary follows what is typed", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await expect(summary(page)).toContainText("Untitled campaign");
  await brief(page, "Festive edit");
  await radio(page, "Product only").check();
  await page.getByLabel("Start date").fill("2027-01-05");
  await page.getByLabel("Budget amount").fill("24000");
  await choose(page.getByLabel("Budget type"), "Daily");
  for (const text of ["Festive edit", "Velvet shawls", "Sales", "Product only", "5 Jan 2027", "Daily budget", "PKR 24,000"]) {
    await expect(summary(page)).toContainText(text);
  }
});

test("an incomplete brand blocks creation and links to brand setup", async ({ page, request }) => {
  await reset(request, { campaigns: 0, brandComplete: false });
  await page.goto(`${origin}/campaigns/new`);
  await expect(page.getByText("Complete the brand profile before creating a campaign.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Finish brand setup" })).toHaveAttribute("href", "/onboarding");
  await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
});

test("saving a draft twice at once creates one campaign and asks for no plan", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await page.getByLabel("Budget amount").fill("24000");
  await save(page).dblclick();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const state = await stubState(request);
  expect(state.count).toBe(1);
  expect(state.campaigns[0].stage).toBe("brief");
  expect(state.planStarts).toEqual([]);
});

test("drafting a plan creates the campaign and sends the planning fields once", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Autumn push");
  await choose(page.getByLabel("Occasion", { exact: true }), "Autumn edit launch · 30 Oct 2026");
  await page.getByLabel("Start date").fill("2027-01-05");
  await page.getByLabel("Budget amount").fill("24000");
  await page.getByLabel("Notes for the planner").fill("Mention free delivery");
  await draftPlan(page).dblclick();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\?job=/);
  const state = await stubState(request);
  expect(state.count).toBe(1);
  expect(state.planStarts).toHaveLength(1);
  expect(state.planStarts[0]).toMatchObject({ starts_on: "2027-01-05", budget_minor: 2_400_000, budget_kind: "lifetime", currency: "PKR", notes: "Mention free delivery" });
  expect(state.planStarts[0].occasion_id).toBeTruthy();
});

test("a refused plan keeps one draft and can be tried again", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await request.post(`${stubApi}/__stub/refuse-plan`);
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await page.getByLabel("Budget amount").fill("24000");
  await draftPlan(page).click();
  const alert = page.getByRole("alert").filter({ hasText: "Your draft is saved" });
  await expect(alert).toContainText("You have no credits left.");
  // The button is at the bottom of a long form, so the message must come to the member.
  await expect(alert).toBeInViewport();
  await expect(alert.getByRole("link", { name: "Open your draft" })).toHaveAttribute("href", /\/campaigns\/[0-9a-f-]{36}$/);
  // What is already saved is locked here; the planning fields stay as typed.
  await expect(page.getByLabel("Campaign name")).toBeDisabled();
  await expect(page.getByLabel("Budget amount")).toHaveValue("24000");
  await page.getByRole("button", { name: /^Try the plan again/ }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\?job=/);
  const state = await stubState(request);
  expect(state.count).toBe(1);
  expect(state.planStarts).toHaveLength(1);
});

test("a missing required field is reported under the field", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Festive edit");
  await radio(page, "Sales").check();
  // Bypass the browser's own check to prove the API's answer is shown.
  await save(page).evaluate((button) => button.closest("form")!.setAttribute("novalidate", ""));
  await save(page).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Festive edit");
  await expect(radio(page, "Sales")).toBeChecked();
});

test("a Viewer opening /campaigns/new sees that only Owners and Editors can create", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await page.goto(`${origin}/campaigns/new`);
  await expect(page.getByText("Only an Owner or Editor can create a campaign.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
});
