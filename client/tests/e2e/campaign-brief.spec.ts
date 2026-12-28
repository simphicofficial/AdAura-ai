import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, dropSession, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose } from "./support/select";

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

const proposal = (page: Page) => page.getByRole("region", { name: "Your proposed campaign" });
const summary = (page: Page) => page.getByRole("complementary", { name: "Live brief" });
const draftPlan = (page: Page) => page.getByRole("button", { name: /^Draft plan/ });
const saveDraft = (page: Page) => page.getByRole("button", { name: "Save draft" });
const saveChanges = (page: Page) => page.getByRole("button", { name: "Save changes" });

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await reset(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("the guide says what comes next and explains every stage", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await expect(page.getByRole("heading", { level: 1, name: "Campaign brief." })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Campaign sections" }).getByRole("link", { name: /^Brief/ })).toHaveAttribute("aria-current", "page");
  await page.getByTitle("See every step").click();
  await expect(page.getByText("Generate a plan.")).toBeVisible();
  const steps = page.getByRole("list", { name: "Campaign steps" });
  await expect(steps.getByRole("listitem")).toHaveCount(6);
  // A created campaign has its brief; the API makes "Plan" the current stage.
  const current = steps.locator('[aria-current="step"]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText("Plan");
  await expect(steps.getByRole("listitem").filter({ hasText: "Campaign brief" })).toContainText("(done)");
  await expect(steps.getByText("Approve the plan")).toBeVisible();
  await expect(page.getByText("Your brand is already here.")).toBeVisible();
});

test("the brief opens with the campaign's own values and a live summary", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday elegance");
  await expect(page.getByRole("radio", { name: /^On a model/ })).toBeChecked();
  await expect(saveDraft(page)).toBeDisabled();
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await expect(summary(page).getByRole("heading", { name: "Everyday grace" })).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("saving a draft keeps the member on the brief and survives a reload", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await page.getByLabel("Budget amount").fill("45000");
  await saveDraft(page).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  // The planning fields are not part of the campaign, so saving must not wipe them.
  await expect(page.getByLabel("Budget amount")).toHaveValue("45000");
  // A second save uses the new revision.
  await page.getByLabel("Product or collection").fill("Lawn co-ords");
  await saveDraft(page).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday grace");
  await expect(page.getByLabel("Product or collection")).toHaveValue("Lawn co-ords");
  expect((await stubState(request)).planStarts).toHaveLength(0);
});

test("drafting a plan shows progress and then the editable proposal", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await choose(page.getByLabel("Occasion", { exact: true }), "Autumn edit launch · 30 Oct 2026");
  await page.getByLabel("Start date").fill("2026-10-23");
  await page.getByLabel("Budget amount").fill("60000");
  await draftPlan(page).click();
  await expect(page.getByRole("region", { name: "Plan progress" })).toBeVisible();
  // The API refuses these while a plan is being drafted; the name stays open.
  await expect(page.getByLabel("Product or collection")).toBeDisabled();
  await expect(page.getByLabel("Campaign name")).toBeEnabled();
  const panel = proposal(page);
  await expect(panel.getByText("PKR 60,000").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Your plan is ready.")).toBeVisible();
  await expect(panel.getByText("Facebook Feed · single image")).toBeVisible();
  await expect(panel.getByLabel("Audience")).toHaveValue("Women 22–45 · Pakistan");
  await expect(panel.getByLabel("Hashtags")).toHaveValue(/#AutumnEdit/);
  await expect(panel.getByRole("group", { name: "Phase 1" })).toBeVisible();
  await expect(summary(page).getByText("23 Oct 2026")).toBeVisible();
});

test("drafting a plan saves changed details first", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Product or collection").fill("Lawn co-ords");
  await draftPlan(page).click();
  await expect(proposal(page).getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  expect((await stored(request, id)).product_name).toBe("Lawn co-ords");
  expect((await stubState(request)).planStarts).toHaveLength(1);
});

test("a change made elsewhere is not overwritten", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await renameElsewhere(request, id, "Renamed by a teammate");
  await page.getByLabel("Campaign name").fill("My own name");
  await page.getByLabel("Budget amount").fill("45000");
  await draftPlan(page).click();
  await expect(page.getByText("Someone else changed this campaign")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("My own name");
  expect(await stored(request, id)).toMatchObject({ name: "Renamed by a teammate", stage: "brief" });
  expect((await stubState(request)).planStarts).toHaveLength(0);

  await page.getByRole("button", { name: "Load the latest version" }).click();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Renamed by a teammate");
  await expect(page.getByText("Someone else changed this campaign")).toHaveCount(0);
  await expect(page.getByLabel("Budget amount")).toHaveValue("45000");
  await page.getByLabel("Campaign name").fill("Agreed name");
  await saveDraft(page).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect((await stored(request, id)).name).toBe("Agreed name");
});

test("a plan refused for credits keeps the saved details, and the next try works", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await nextWrite(request, { plan: "insufficient_credits" });
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await draftPlan(page).click();
  const alert = page.getByRole("alert").filter({ hasText: "The plan could not be requested" });
  await expect(alert).toContainText("Your changes are saved.");
  await expect(alert.getByRole("link", { name: "See plans and credits" })).toHaveAttribute("href", "/billing");
  expect((await stored(request, id)).name).toBe("Everyday grace");
  await draftPlan(page).click();
  await expect(proposal(page).getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  expect((await stubState(request)).count).toBe(3);
});

test("a repeat after a lost answer does not ask for a second plan", async ({ page, request }) => {
  await nextWrite(request, { plan: "lost" });
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await draftPlan(page).click();
  await expect(page.getByText("AdAura could not be reached. Try again.")).toBeVisible();
  await draftPlan(page).click();
  await expect(proposal(page).getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  expect((await stubState(request)).planStarts).toHaveLength(1);
});

test("editing the proposal saves a new version and opens the plan review", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await page.goto(`${origin}/campaigns/${id}`);
  const panel = proposal(page);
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
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Autumn edit · Emerald")}`);
  const panel = proposal(page);
  const first = panel.getByRole("group", { name: "Phase 1" }).getByLabel("Phase budget");
  await first.fill(String(Number(await first.inputValue()) + 5000));
  await panel.getByRole("button", { name: "Save and review plan" }).click();
  await expect(panel.getByText("The phase budgets do not add up to the planned spend.")).toBeVisible();
  await expect(panel.getByLabel("Audience")).toHaveValue("Women 22–45 · Pakistan");
});

test("a failed draft is tried again on the same campaign with the same guidance", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/fail-next-plan`);
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Budget amount").fill("45000");
  await draftPlan(page).click();
  await expect(page.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("The planner did not answer in time. No credit was used.")).toBeVisible();
  await expect(page.getByLabel("Budget amount")).toHaveValue("45000");
  await page.getByRole("button", { name: "Draft plan again" }).click();
  await expect(proposal(page).getByText("PKR 45,000").first()).toBeVisible({ timeout: 20_000 });
  const after = await stubState(request);
  expect(after.count).toBe(3);
  expect(after.planStarts).toHaveLength(2);
});

test("a failed redraft after asking for changes says why and keeps the last plan", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await request.post(`${stubApi}/__stub/fail-next-plan`);
  await page.goto(`${origin}/campaigns/${id}/plan`);
  await page.getByRole("button", { name: "Ask for a new draft" }).click();
  await page.getByLabel("What should change?").fill("Use a bolder tone.");
  await page.getByRole("button", { name: /^Draft again/ }).click();
  const panel = proposal(page);
  await expect(page.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("The planner did not answer in time. No credit was used.")).toBeVisible();
  await expect(panel.getByLabel("Audience")).toHaveValue("Women 22–45 · Pakistan");
});

test("a proposal whose phase budgets are not whole units saves an edit", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await request.post(`${stubApi}/__stub/uneven-plan`, { data: { campaignId: id } });
  await page.goto(`${origin}/campaigns/${id}`);
  const panel = proposal(page);
  await panel.getByLabel("Tone").fill("Calm and assured");
  await panel.getByRole("button", { name: "Save and review plan" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/plan$`));
});

test("a daily budget is labelled per day and its plan saves an edit", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  const panel = proposal(page);
  await page.getByLabel("Budget amount").fill("2000");
  await choose(page.getByLabel("Budget type"), "Daily");
  await draftPlan(page).click();
  await expect(panel.getByLabel("Budget per day (PKR)")).toHaveValue("2000", { timeout: 20_000 });
  await panel.getByLabel("Tone").fill("Calm and assured");
  await panel.getByRole("button", { name: "Save and review plan" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/plan$`));
});

test("changing the product after approval warns first, then asks for a new plan", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Winter textures")}`);
  await expect(page.getByRole("link", { name: "View the approved plan" }).first()).toBeVisible();
  await expect(draftPlan(page)).toHaveCount(0);
  await page.getByLabel("Product or collection").fill("Pashmina shawls");
  await expect(page.getByText("Saving this change withdraws the current plan.")).toBeVisible();
  await saveChanges(page).click();
  await expect(
    page.getByText("The plan approval was withdrawn because the campaign changed. Draft the plan again to continue."),
  ).toBeVisible();
  await expect(draftPlan(page)).toBeVisible();
  // The last plan's budget is the starting point for the next one.
  await expect(page.getByLabel("Budget amount")).toHaveValue("60000");
});

test("renaming a campaign keeps its approved plan", async ({ page, request }) => {
  const id = await campaignId(request, "Winter textures");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Winter warmth");
  await expect(page.getByText("Saving this change withdraws the current plan.")).toHaveCount(0);
  await saveChanges(page).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect(await stored(request, id)).toMatchObject({ name: "Winter warmth", stage: "creative_input" });
});

test("only the name of a live campaign can change, and nothing of a finished one", async ({ page, request }) => {
  await reset(request, { delivered: true });
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Summer lawn")}`);
  await expect(page.getByLabel("Campaign name")).toBeEnabled();
  await expect(page.getByLabel("Product or collection")).toBeDisabled();
  await expect(page.getByRole("radio", { name: /^Sales/ })).toBeDisabled();
  await expect(page.getByText("Only the name can change now that this campaign has been published.")).toBeVisible();

  await page.goto(`${origin}/campaigns/${await campaignId(request, "Spring florals")}`);
  await expect(page.getByLabel("Campaign name")).toBeDisabled();
  await expect(page.getByText("This campaign is finished, so its brief can no longer change.")).toBeVisible();
  await expect(saveChanges(page)).toHaveCount(0);
});

test("an unknown campaign id shows not found", async ({ page }) => {
  await page.goto(`${origin}/campaigns/00000000-0000-4000-8000-000000000000`);
  await expect(page.getByRole("heading", { name: "Campaign not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to campaigns" })).toHaveAttribute("href", "/campaigns");
});

test("a Viewer sees the brief and proposal without inputs", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Autumn edit · Emerald")}`);
  await expect(page.getByRole("region", { name: "Your proposed campaign" }).getByText("Women 22–45 · Pakistan")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save and review plan" })).toHaveCount(0);
  await expect(draftPlan(page)).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
});

test("a repeat after a lost save is not mistaken for a teammate's change", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Product or collection").fill("Lawn co-ords");
  await nextWrite(request, { update: "lost" });
  await saveDraft(page).click();
  await expect(page.getByText("AdAura could not be reached. Try again.")).toBeVisible();
  await expect(page.getByLabel("Product or collection")).toHaveValue("Lawn co-ords");
  await draftPlan(page).click();
  await expect(proposal(page).getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  expect(await stored(request, id)).toMatchObject({ product_name: "Lawn co-ords", revision: 2 });
});

test("changing the budget after a lost plan answer explains that a plan was already asked for", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await nextWrite(request, { plan: "lost" });
  await draftPlan(page).click();
  await expect(page.getByText("AdAura could not be reached. Try again.")).toBeVisible();
  await page.getByLabel("Budget amount").fill("9000");
  await draftPlan(page).click();
  await expect(page.getByText("You already asked for a plan, so the new dates and budget were not used.")).toBeVisible();
  // The page catches up with the plan that is being drafted or is ready.
  await expect(draftPlan(page)).toHaveCount(0);
  expect((await stubState(request)).planStarts).toHaveLength(1);
});

test("text in a field that closes meanwhile is not left as an unsaved change", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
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
  await page.goto(`${origin}/campaigns/${id}`);
  await draftPlan(page).click();
  await expect(page.getByText("The plan could not be drafted.")).toBeVisible({ timeout: 20_000 });
  const failedAt = page.url();
  // A teammate's draft succeeds. The stub finishes it when it is first read.
  const again = await request.post(`${stubApi}/v1/campaigns/${id}/plans`, { data: {}, headers: { "Idempotency-Key": crypto.randomUUID() } });
  await request.get(`${stubApi}/v1/jobs/${(await again.json()).job_id}`);
  await page.goto(failedAt);
  await expect(proposal(page).getByLabel("Audience")).toBeVisible();
  await expect(page.getByText("The plan could not be drafted.")).toHaveCount(0);
});

test("a plan that cannot be read says so instead of disappearing", async ({ page, request }) => {
  const id = await campaignId(request, "Autumn edit · Emerald");
  await trouble(request, { fail: "plan" });
  await page.goto(`${origin}/campaigns/${id}`);
  await expect(page.getByLabel("Campaign name")).toHaveValue("Autumn edit · Emerald");
  await expect(page.getByText("Your plan could not be loaded.")).toBeVisible();
  await trouble(request, {});
  await page.getByRole("link", { name: "Reload" }).click();
  await expect(proposal(page).getByLabel("Audience")).toBeVisible();
});

test("spaces are not accepted as a product", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Product or collection").fill("   ");
  await draftPlan(page).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  expect(await stored(request, id)).toMatchObject({ product_name: "Lawn suits", stage: "brief" });
});

test("Enter saves and never spends a credit", async ({ page, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Budget amount").fill("9000");
  await page.getByLabel("Budget amount").press("Enter");
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await page.getByLabel("Campaign name").press("Enter");
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect((await stored(request, id)).name).toBe("Everyday grace");
  expect((await stubState(request)).planStarts).toHaveLength(0);
});

test("saving while offline keeps what was typed", async ({ page, context, request }) => {
  const id = await campaignId(request, "Everyday elegance");
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.setOffline(true);
  await saveDraft(page).click();
  await expect(page.getByText("Check your connection and try again.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday grace");
  await context.setOffline(false);
  await saveDraft(page).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect((await stored(request, id)).name).toBe("Everyday grace");
});

test("losing the Editor role while writing is explained and keeps the text", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await page.getByLabel("Campaign name").fill("Everyday grace");
  await nextWrite(request, { update: "forbidden" });
  await saveDraft(page).click();
  await expect(page.getByText("Your role does not allow this.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Everyday grace");
});

test("switching business leaves the other business's campaign", async ({ page, request }) => {
  const { businessB } = loadFixtures();
  await page.goto(`${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`);
  await page.getByLabel("Campaign name").fill("Only for business A");
  // The API answers "not found" for a campaign of another business.
  await reset(request, { campaigns: 0 });
  await page.waitForFunction(() => window.Clerk?.loaded);
  await page.evaluate((organization) => window.Clerk!.setActive({ organization }), businessB.id);
  await expect(page.getByLabel("Campaign name")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Campaign not found" })).toBeVisible();
});

test("a slow brief shows it is loading, and a failed one can be retried", async ({ page, request }) => {
  await page.goto(`${origin}/campaigns`);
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
  await page.goto(`http://localhost:3108${path}`);
  await expect(page.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible();
  await dropSession(page);
  await page.goto(origin + path);
  await expect(page).toHaveURL(/\/sign-in/);
});
