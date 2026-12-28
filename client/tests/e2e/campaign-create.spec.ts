import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo, dropSession } from "./support/identity";
import { choose } from "./support/select";

// FR-024, FR-025 and FR-032 (the new campaign brief) with the FR-017 gate, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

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
    createKeys: string[];
  };

/** Makes the next create or plan request go wrong: a refusal code, or "lost" (done, but the answer never arrives). */
const nextWrite = (request: APIRequestContext, data: { create?: string; plan?: string }) => request.post(`${stubApi}/__stub/next-write`, { data });
const problem = (page: Page) => page.locator("form").getByRole("alert");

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
  await nextWrite(request, { plan: "insufficient_credits" });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await page.getByLabel("Budget amount").fill("24000");
  await draftPlan(page).click();
  const alert = page.getByRole("alert").filter({ hasText: "Your draft is saved" });
  await expect(alert).toContainText("There are not enough credits for this.");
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

test("spaces alone do not count as a name", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "   ");
  await save(page).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  expect((await stubState(request)).count).toBe(0);
});

test("a refusal, then a lost answer, still ends with one campaign", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await nextWrite(request, { create: "no_capacity" });
  await save(page).click();
  await expect(problem(page)).toContainText("Your plan has no free slot for this.");
  await expect(problem(page).getByRole("link", { name: "See plans and credits" })).toHaveAttribute("href", "/billing");
  await nextWrite(request, { create: "lost" });
  await save(page).click();
  await expect(problem(page)).toContainText("Try again");
  await expect(page.getByLabel("Campaign name")).toHaveValue("Festive edit");
  await save(page).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  expect((await stubState(request)).count).toBe(1);
});

test("a save still being processed is not sent again as a new campaign", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await nextWrite(request, { create: "idempotency_in_progress" });
  await save(page).click();
  await expect(problem(page)).toContainText("still being processed");
  await save(page).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const { createKeys } = await stubState(request);
  expect(createKeys).toHaveLength(2);
  expect(createKeys[1]).toBe(createKeys[0]);
});

test("going back and saving again creates a second campaign", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await save(page).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/campaigns\/new$/);
  await brief(page, "Second edit");
  await save(page).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  expect((await stubState(request)).campaigns.map((c) => c.name).sort()).toEqual(["Festive edit", "Second edit"]);
});

test("changing the details after a lost answer warns before saving a second campaign", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await nextWrite(request, { create: "lost" });
  await save(page).click();
  await expect(problem(page)).toContainText("Try again");
  await page.getByLabel("Campaign name").fill("Second edit");
  await save(page).click();
  await expect(problem(page)).toContainText("You already saved a campaign from this form.");
  expect((await stubState(request)).count).toBe(1);
  await save(page).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  expect((await stubState(request)).count).toBe(2);
});

test("asking again after a lost plan answer opens the plan already being drafted", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await nextWrite(request, { plan: "lost" });
  await draftPlan(page).click();
  await expect(problem(page)).toContainText("Your draft is saved");
  await page.getByRole("button", { name: /^Try the plan again/ }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\?job=/);
  expect((await stubState(request)).planStarts).toHaveLength(1);
});

test("changing the budget after a lost plan answer explains that a plan was asked for", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await nextWrite(request, { plan: "lost" });
  await draftPlan(page).click();
  await expect(problem(page)).toContainText("Your draft is saved");
  await page.getByLabel("Budget amount").fill("9000");
  await page.getByRole("button", { name: /^Try the plan again/ }).click();
  await expect(problem(page)).toContainText("You already asked for a plan with other details.");
  const state = await stubState(request);
  expect(state.count).toBe(1);
  expect(state.planStarts).toHaveLength(1);
});

test("saving while offline keeps what was typed and says it was not saved", async ({ page, context, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await brief(page, "Festive edit");
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.setOffline(true);
  await save(page).click();
  await expect(problem(page)).toContainText("Check your connection and try again.");
  await expect(page.getByLabel("Campaign name")).toHaveValue("Festive edit");
  await context.setOffline(false);
  await save(page).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  expect((await stubState(request)).count).toBe(1);
});

test("a brief typed for one business is dropped on switching to another", async ({ page }) => {
  const { businessB } = loadFixtures();
  await page.goto(`${origin}/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Only for business A");
  await page.waitForFunction(() => window.Clerk?.loaded);
  await page.evaluate((organization) => window.Clerk!.setActive({ organization }), businessB.id);
  await expect(page.getByLabel("Campaign name")).toHaveValue("");
});

test("an occasion that is gone is not carried along", async ({ page }) => {
  await page.goto(`${origin}/campaigns/new?occasion=00000000-0000-4000-8000-000000000000%7C2026`);
  await expect(page.getByLabel("Occasion", { exact: true })).toContainText("No occasion");
});

test("when occasions cannot be read the form still works and says so", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/campaign-trouble`, { data: { fail: "occasions" } });
  await page.goto(`${origin}/campaigns/new`);
  await expect(page.getByText("Your occasions could not be loaded.")).toBeVisible();
  await page.getByLabel("Campaign name").fill("Festive edit");
  await save(page).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
});

test("a budget above the limit is stopped in the form", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Festive edit");
  const budget = page.getByLabel("Budget amount");
  await budget.fill("99999999999");
  await draftPlan(page).click();
  expect(await budget.evaluate((input: HTMLInputElement) => input.validity.rangeOverflow)).toBe(true);
  expect((await stubState(request)).count).toBe(3);
});

test("losing the Editor role while writing is explained and keeps the text", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Festive edit");
  await nextWrite(request, { create: "forbidden" });
  await save(page).click();
  await expect(problem(page)).toContainText("Your role does not allow this.");
  await expect(page.getByLabel("Campaign name")).toHaveValue("Festive edit");
});

test("a slow form shows it is loading, and a failed one can be retried", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns`);
  await request.post(`${stubApi}/__stub/campaign-trouble`, { data: { slowMs: 3000 } });
  await page.getByRole("link", { name: "New campaign" }).first().click();
  await expect(page.getByText("Loading the campaign form…")).toBeAttached({ timeout: 2500 });
  await expect(page.getByLabel("Campaign name")).toBeVisible();
  await request.post(`${stubApi}/__stub/campaign-trouble`, { data: { fail: "detail" } });
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible();
});

test("signed out goes to sign-in, and an unreachable service says so", async ({ page }) => {
  // Cookies are shared across localhost ports; 3108 cannot reach the API.
  await page.goto("http://localhost:3108/campaigns/new");
  await expect(page.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible();
  await dropSession(page);
  await page.goto(`${origin}/campaigns/new`);
  await expect(page).toHaveURL(/\/sign-in/);
});
