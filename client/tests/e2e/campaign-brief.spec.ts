import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, dropSession, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-025 to FR-032 and FR-095 on the campaign brief, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

async function reset(request: APIRequestContext, data: Record<string, unknown> = {}) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3, ...data } });
}

const stubState = async (request: APIRequestContext) =>
  (await (await request.get(`${stubApi}/__stub/campaigns`)).json()) as {
    count: number;
    campaigns: { id: string; name: string; product_name: string; stage: string; revision: number }[];
    planStarts: Record<string, unknown>[];
  };

async function campaignId(request: APIRequestContext, name: string): Promise<string> {
  return (await stubState(request)).campaigns.find((c) => c.name === name)!.id;
}
const stored = async (request: APIRequestContext, id: string) => (await stubState(request)).campaigns.find((c) => c.id === id)!;

/** Makes the next plan or save go wrong: a refusal code, or "lost" (done, but the answer never arrives). */
const nextWrite = (request: APIRequestContext, data: { plan?: string; update?: string }) => request.post(`${stubApi}/__stub/next-write`, { data });
const trouble = (request: APIRequestContext, data: { fail?: string; slowMs?: number }) => request.post(`${stubApi}/__stub/campaign-trouble`, { data });
/** Another member renames the campaign while it is open here. */
const renameElsewhere = async (request: APIRequestContext, id: string, name: string) =>
  request.patch(`${stubApi}/v1/campaigns/${id}`, { data: { expected_revision: (await stored(request, id)).revision, name } });

/** A finished draft opens the plan by itself. */
const planReady = (page: Page) => expect(page).toHaveURL(/\/plan$/, { timeout: 20_000 });
const summary = (page: Page) => page.getByRole("complementary", { name: "Live brief" });
const draftPlan = (page: Page) => page.getByRole("button", { name: /^Draft plan/ });
const saveDraft = (page: Page) => page.getByRole("button", { name: "Save draft" });

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await reset(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("the guide says what comes next and explains every stage", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await expect(page.getByRole("heading", { level: 1, name: "Campaign brief." })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Campaign steps" }).getByRole("link", { name: /^Brief/ })).toHaveAttribute("aria-current", "step");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("dialog").getByLabel("Action").selectOption("See every step");
  await page.getByRole("dialog").getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Generate a plan.")).toBeVisible();
  const steps = page.getByRole("list", { name: "Campaign steps" });
  await expect(steps.getByRole("listitem")).toHaveCount(6);
  // A created campaign has its brief; the API makes "Plan" the current stage.
  const current = steps.locator('[aria-current="step"]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText("Plan");
  await expect(steps.getByRole("listitem").filter({ hasText: "Campaign brief" })).toContainText("(done)");
  await expect(steps.getByText("Approve the plan")).toBeVisible();
});

test("the brief opens with the campaign's own values and a live summary", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday elegance");
  await expect(page.getByRole("radio", { name: /^On a model/ })).toBeChecked();
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await expect(summary(page).getByRole("heading", { name: "Everyday grace" })).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("saving a draft keeps the member on the brief and survives a reload", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await page.getByLabel("Budget in USD").fill("45000");
  await saveDraft(page).click();
  await expect(page.getByText("Saved just now")).toBeVisible();
  // The planning fields are not part of the campaign, so saving must not wipe them.
  await expect(page.getByLabel("Budget in USD")).toHaveValue("45000");
  // A second save uses the new revision.
  await page.getByLabel("Product or collection").fill("Lawn co-ords");
  await saveDraft(page).click();
  await expect(page.getByText("Saved just now")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday grace");
  await expect(page.getByLabel("Product or collection")).toHaveValue("Lawn co-ords");
  expect((await stubState(request)).planStarts).toHaveLength(0);
});

test("drafting a plan shows progress and then opens the plan", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await page.getByLabel("Occasion").fill("Autumn edit launch");
  await page.getByLabel("Budget type").selectOption("Lifetime");
  await page.getByLabel("Start date").fill("2026-10-23");
  await page.getByLabel("Budget in USD").fill("60000");
  await draftPlan(page).click();
  await expect(page.getByRole("region", { name: "Plan progress" })).toBeVisible();
  // The API refuses these while a plan is being drafted; the name stays open.
  await expect(page.getByLabel("Product or collection")).toBeDisabled();
  await expect(page.getByLabel("Campaign name")).toBeEnabled();
  await planReady(page);
  await expect(page.getByText("$60,000").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Campaign timeline" })).toContainText("23 Oct");
  expect((await stubState(request)).planStarts[0].occasion_id).toBeTruthy();
});

test("drafting a plan saves changed details first", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Product or collection").fill("Lawn co-ords");
  await draftPlan(page).click();
  await planReady(page);
  expect((await stored(request, id)).product_name).toBe("Lawn co-ords");
  expect((await stubState(request)).planStarts).toHaveLength(1);
});

test("a change made elsewhere is not overwritten", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await renameElsewhere(request, id, "Renamed by a teammate");
  await page.getByLabel("Campaign name").fill("My own name");
  await page.getByLabel("Budget in USD").fill("45000");
  await draftPlan(page).click();
  await expect(page.getByText("Someone else changed this campaign")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("My own name");
  expect(await stored(request, id)).toMatchObject({ name: "Renamed by a teammate", stage: "brief" });
  expect((await stubState(request)).planStarts).toHaveLength(0);

  await page.getByRole("button", { name: "Load the latest version" }).click();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Renamed by a teammate");
  await expect(page.getByText("Someone else changed this campaign")).toHaveCount(0);
  await expect(page.getByLabel("Budget in USD")).toHaveValue("45000");
  await page.getByLabel("Campaign name").fill("Agreed name");
  await saveDraft(page).click();
  await expect(page.getByText("Saved just now")).toBeVisible();
  expect((await stored(request, id)).name).toBe("Agreed name");
});

test("a plan refused for credits keeps the saved details, and the next try works", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await nextWrite(request, { plan: "insufficient_credits" });
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await draftPlan(page).click();
  const alert = page.getByRole("alert").filter({ hasText: "The plan could not be requested" });
  await expect(alert).toContainText("Your changes are saved.");
  await expect(alert.getByRole("link", { name: "See plans and credits" })).toHaveAttribute("href", "/billing");
  expect((await stored(request, id)).name).toBe("Everyday grace");
  await draftPlan(page).click();
  await planReady(page);
  expect((await stubState(request)).count).toBe(3);
});

test("a repeat after a lost answer does not ask for a second plan", async ({ page, request }) => {
  await nextWrite(request, { plan: "lost" });
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await draftPlan(page).click();
  await expect(page.getByText("AdAura could not be reached. Try again.")).toBeVisible();
  await draftPlan(page).click();
  await planReady(page);
  expect((await stubState(request)).planStarts).toHaveLength(1);
});

test("a failed draft is tried again on the same campaign with the same guidance", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/fail-next-plan`);
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Budget type").selectOption("Lifetime");
  await page.getByLabel("Budget in USD").fill("45000");
  await draftPlan(page).click();
  await expect(page.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("The planner did not answer in time. No credit was used.")).toBeVisible();
  await expect(page.getByLabel("Budget in USD")).toHaveValue("45000");
  await page.getByRole("button", { name: /^Draft plan again/ }).click();
  await planReady(page);
  await expect(page.getByText("$45,000").first()).toBeVisible();
  const after = await stubState(request);
  expect(after.count).toBe(3);
  expect(after.planStarts).toHaveLength(2);
});

test("a failed redraft after asking for changes says why and keeps the last plan", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await request.post(`${stubApi}/__stub/fail-next-plan`);
  await openReady(page, `${origin}/campaigns/${id}/plan`);
  await page.getByRole("button", { name: "Ask for a new draft" }).click();
  await page.getByLabel("What should change?").fill("Use a bolder tone.");
  await page.getByRole("button", { name: /^Draft again/ }).click();
  await expect(page.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("The planner did not answer in time. No credit was used.")).toBeVisible();
  await expect(page.getByLabel("Target audience")).toHaveValue("Women 22–45 · Pakistan");
});

test("new dates or a new budget ask for a new version of a plan that still waits", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await openReady(page, `${origin}/campaigns/${id}`);
  await expect(page.getByRole("link", { name: "View current plan" })).toHaveAttribute("href", `/campaigns/${id}/plan`);
  await page.getByLabel("Budget in USD").fill("90000");
  await expect(page.getByRole("link", { name: "View current plan" })).toHaveCount(0);
  await draftPlan(page).click();
  await planReady(page);
  const plans = await (await request.get(`${stubApi}/v1/campaigns/${id}/plans`)).json();
  expect(plans.versions[0].version).toBe(2);
  expect(plans.decisions[0].feedback).toContain("90000");
});

test("changing the product after approval withdraws it and asks for a new plan", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Winter textures")}`);
  await expect(page.getByRole("link", { name: "View current plan" })).toBeVisible();
  await expect(draftPlan(page)).toHaveCount(0);
  await page.getByLabel("Product or collection").fill("Pashmina shawls");
  await expect(page.getByText("Changes require a new plan approval.")).toBeVisible();
  await saveDraft(page).click();
  await expect(
    page.getByText("The plan approval was withdrawn because the campaign changed. Draft the plan again to continue."),
  ).toBeVisible();
  await expect(draftPlan(page)).toBeVisible();
  // The last plan's budget is the starting point for the next one.
  await expect(page.getByLabel("Budget in USD")).toHaveValue("60000");
});

test("renaming a campaign keeps its approved plan", async ({ page, request }) => {
  const id = await campaignId(request, "Winter textures");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Winter warmth");
  await saveDraft(page).click();
  await expect(page.getByText("Saved just now")).toBeVisible();
  expect(await stored(request, id)).toMatchObject({ name: "Winter warmth", stage: "creative_input" });
});

test("only the name of a live campaign can change, and nothing of a finished one", async ({ page, request }) => {
  await reset(request, { delivered: true });
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Summer lawn")}`);
  await expect(page.getByLabel("Campaign name")).toBeEnabled();
  await expect(page.getByLabel("Product or collection")).toBeDisabled();
  await expect(page.getByRole("radio", { name: /^Sales/ })).toBeDisabled();
  await expect(page.getByText("Only the name can change now that this campaign has been published.")).toBeVisible();

  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Spring florals")}`);
  await expect(page.getByText("This campaign is finished, so its brief can no longer change.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveCount(0);
  // The Owner is not told that an Owner could change it.
  await expect(page.getByText(/An Owner or Editor|an Owner or Editor/)).toHaveCount(0);
  await expect(saveDraft(page)).toHaveCount(0);
});

test("an unknown campaign id shows not found", async ({ page }) => {
  await openReady(page, `${origin}/campaigns/00000000-0000-4000-8000-000000000000`);
  await expect(page.getByRole("heading", { name: "Campaign not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to campaigns" })).toHaveAttribute("href", "/campaigns");
});

test("a Viewer sees the brief and proposal without inputs", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Autumn edit · Emerald")}`);
  await expect(page.getByRole("region", { name: "Your proposed campaign" }).getByText("Women 22–45 · Pakistan")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expect(draftPlan(page)).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
});

test("a repeat after a lost save is not mistaken for a teammate's change", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Product or collection").fill("Lawn co-ords");
  await nextWrite(request, { update: "lost" });
  await saveDraft(page).click();
  await expect(page.getByText("AdAura could not be reached. Try again.")).toBeVisible();
  await expect(page.getByLabel("Product or collection")).toHaveValue("Lawn co-ords");
  await draftPlan(page).click();
  await planReady(page);
  expect(await stored(request, id)).toMatchObject({ product_name: "Lawn co-ords", revision: 2 });
});

test("changing the budget after a lost plan answer explains that a plan was already asked for", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await nextWrite(request, { plan: "lost" });
  await draftPlan(page).click();
  await expect(page.getByText("AdAura could not be reached. Try again.")).toBeVisible();
  await page.getByLabel("Budget in USD").fill("9000");
  await draftPlan(page).click();
  await expect(page.getByText("You already asked for a plan, so the new dates and budget were not used.")).toBeVisible();
  // The page catches up with the plan that is being drafted or is ready.
  await expect(draftPlan(page)).toHaveCount(0);
  expect((await stubState(request)).planStarts).toHaveLength(1);
});

test("text in a field that closes meanwhile is not left as an unsaved change", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Product or collection").fill("Lawn co-ords");
  // A teammate asks for the plan first.
  await request.post(`${stubApi}/v1/campaigns/${id}/plans`, { data: {}, headers: { "Idempotency-Key": crypto.randomUUID() } });
  await saveDraft(page).click();
  await expect(page.getByText("A plan is being drafted. Change these fields when it is ready.")).toBeVisible();
  await expect(page.getByLabel("Product or collection")).toBeDisabled();
  await expect(page.getByLabel("Product or collection")).toHaveValue("Lawn suits");
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
});

test("an old failure is not shown over a newer plan", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/fail-next-plan`);
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await draftPlan(page).click();
  await expect(page.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  const failedAt = page.url();
  // A teammate's draft succeeds. The stub finishes it when it is first read.
  const again = await request.post(`${stubApi}/v1/campaigns/${id}/plans`, { data: {}, headers: { "Idempotency-Key": crypto.randomUUID() } });
  await request.get(`${stubApi}/v1/jobs/${(await again.json()).job_id}`);
  await openReady(page, failedAt);
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByText("The plan could not be drafted.")).toHaveCount(0);
});

test("a plan that cannot be read says so instead of disappearing", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await trouble(request, { fail: "plan" });
  await openReady(page, `${origin}/campaigns/${id}`);
  await expect(page.getByLabel("Campaign name")).toHaveValue("Autumn edit · Emerald");
  await expect(page.getByText("Your plan could not be loaded.")).toBeVisible();
  await trouble(request, {});
  await page.getByRole("link", { name: "Reload" }).click();
  await expect(page.getByRole("link", { name: "View current plan" })).toBeVisible();
});

test("spaces are not accepted as a product", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Product or collection").fill("   ");
  await draftPlan(page).click();
  await expect(page.getByText("Enter product or collection.")).toBeVisible();
  expect(await stored(request, id)).toMatchObject({ product_name: "Lawn suits", stage: "brief" });
});

test("Enter saves and never spends a credit", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Budget in USD").fill("9000");
  await page.getByLabel("Budget in USD").press("Enter");
  await expect(page.getByText("Saved just now")).toBeVisible();
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await page.getByLabel("Campaign name").press("Enter");
  await expect(page.getByText("Saved just now")).toBeVisible();
  expect((await stored(request, id)).name).toBe("Everyday grace");
  expect((await stubState(request)).planStarts).toHaveLength(0);
});

test("saving while offline keeps what was typed", async ({ page, context, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.setOffline(true);
  await saveDraft(page).click();
  await expect(page.getByText("Check your connection and try again.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday grace");
  await context.setOffline(false);
  await saveDraft(page).click();
  await expect(page.getByText("Saved just now")).toBeVisible();
  expect((await stored(request, id)).name).toBe("Everyday grace");
});

test("losing the Editor role while writing is explained and keeps the text", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await nextWrite(request, { update: "forbidden" });
  await saveDraft(page).click();
  await expect(page.getByText("Your role does not allow this.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday grace");
});

test("switching business leaves the other business's campaign", async ({ page, request }) => {
  const { businessB } = loadFixtures();
  await openReady(page, `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await page.getByLabel("Campaign name").fill("Only for business A");
  // The API answers "not found" for a campaign of another business.
  await reset(request, { campaigns: 0 });
  await page.waitForFunction(() => window.Clerk?.loaded);
  await page.evaluate((organization) => window.Clerk!.setActive({ organization }), businessB.id);
  await expect(page.getByLabel("Campaign name")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Campaign not found" })).toBeVisible();
});

test("a slow brief shows it is loading, and a failed one can be retried", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns`);
  const id = await campaignId(request, "Everyday elegance");
  await trouble(request, { slowMs: 3000 });
  await page.goto(`${origin}/campaigns/${id}`, { waitUntil: "commit" });
  await expect(page.getByText("Loading the campaign…")).toBeAttached({ timeout: 2500 });
  await expect(page.getByLabel("Campaign name")).toBeVisible();
  await trouble(request, { fail: "detail" });
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible();
});

test("signed out goes to sign-in, and an unreachable service says so", async ({ page, request }) => {
  const path = `/campaigns/${await campaignId(request, "Everyday elegance")}`;
  // Cookies are shared across localhost ports; 3108 cannot reach the API.
  await openReady(page, `http://localhost:3108${path}`);
  await expect(page.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible();
  await dropSession(page);
  await page.goto(origin + path);
  await expect(page).toHaveURL(/\/sign-in/);
});

test("the audience, dates and budget are saved with the campaign, for every device and teammate", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByLabel("Target audience").fill("Students in Karachi");
  await page.getByLabel("Start date").fill("2027-02-01");
  await page.getByLabel("Duration in days").fill("21");
  await page.getByLabel("Budget in USD").fill("2500");
  await saveDraft(page).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  const campaign = async () => (await (await request.get(`${stubApi}/v1/campaigns/${id}`)).json()) as Record<string, unknown>;
  expect(await campaign()).toMatchObject({ audience: "Students in Karachi", starts_on: "2027-02-01", days: 21, budget_minor: 250_000, budget_kind: "daily", currency: "USD" });

  // Another device: nothing of this campaign is in the browser.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByLabel("Target audience")).toHaveValue("Students in Karachi");
  await expect(page.getByLabel("Duration in days")).toHaveValue("21");

  // A teammate changes it: what was saved here does not hide the newer value.
  const { revision } = (await campaign()) as { revision: number };
  await request.patch(`${stubApi}/v1/campaigns/${id}`, { data: { expected_revision: revision, days: 30 } });
  await page.reload();
  await expect(page.getByLabel("Duration in days")).toHaveValue("30");
  await expect(page.getByLabel("Budget in USD")).toHaveValue("2500");
});
