import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, dropSession, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-123 and FR-124: a plan being drafted is followed live, against the stub API and its event stream.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

const post = (request: APIRequestContext, path: string, data: Record<string, unknown> = {}) => request.post(`${stubApi}${path}`, { data });
/** Moves the plan being drafted: {status} while it runs, {finish} to end it. */
const job = (request: APIRequestContext, data: { hold?: boolean; status?: string; finish?: boolean }) => post(request, "/__stub/job", data);
const stream = async (request: APIRequestContext) =>
  (await (await request.get(`${stubApi}/__stub/events`)).json()) as { open: number; connects: (string | null)[]; jobReads: number };

async function campaignId(request: APIRequestContext, name = "Everyday elegance"): Promise<string> {
  const { campaigns } = (await (await request.get(`${stubApi}/__stub/campaigns`)).json()) as { campaigns: { id: string; name: string }[] };
  return campaigns.find((c) => c.name === name)!.id;
}

/** Asks for a plan as another member or tab would. */
async function startElsewhere(request: APIRequestContext, id: string): Promise<string> {
  const answer = await request.post(`${stubApi}/v1/campaigns/${id}/plans`, { data: {}, headers: { "Idempotency-Key": crypto.randomUUID() } });
  return ((await answer.json()) as { job_id: string }).job_id;
}

const progress = (page: Page) => page.getByRole("region", { name: "Plan progress" });
/** The finished plan: opened by itself after drafting here, offered when someone else asked for it. */
const finished = (page: Page) => page.getByRole("link", { name: "View current plan" }).or(page.getByRole("region", { name: "Plan decision" }));
const connected = (request: APIRequestContext, count = 1) => expect.poll(async () => (await stream(request)).open).toBe(count);

/** A plan held in progress, open on the campaign, with its stream connected. */
async function drafting(page: Page, request: APIRequestContext): Promise<string> {
  const id = await campaignId(request);
  await openReady(page, `${origin}/campaigns/${id}`);
  await page.getByRole("button", { name: /^Draft plan/ }).click();
  await expect(progress(page)).toBeVisible();
  await connected(request);
  return id;
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await post(request, "/__stub/ready");
  await post(request, "/__stub/brand-reset");
  await post(request, "/__stub/p2-reset", { brandComplete: true, campaigns: 3 });
  await job(request, { hold: true });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("a finished plan appears at once, without waiting for the next check", async ({ page, request }) => {
  await drafting(page, request);
  await expect(progress(page).getByRole("heading", { name: "Drafting your campaign plan." })).toBeVisible();
  await expect(progress(page).getByRole("listitem")).toHaveCount(3);
  await expect(progress(page).getByRole("listitem").nth(1)).toHaveAttribute("aria-current", "step");
  // Past the quick checks: with the stream open the page only looks again every 15 seconds.
  await page.waitForTimeout(3000);
  await job(request, { finish: true });
  await expect(finished(page)).toBeVisible({ timeout: 5000 });
  await expect(progress(page)).toHaveCount(0);
});

test("a finished plan appears on a slow connection too", async ({ page, request }) => {
  test.setTimeout(60_000);
  await drafting(page, request);
  // Slower than the pause between two checks: a new check must not cut off the page that is loading the plan.
  await post(request, "/__stub/campaign-trouble", { slowMs: 2500 });
  await job(request, { finish: true });
  await expect(finished(page)).toBeVisible({ timeout: 25_000 });
});

test("a second try is explained while it runs", async ({ page, request }) => {
  await drafting(page, request);
  await job(request, { status: "retrying" });
  await expect(progress(page).getByText("That didn’t work the first time. Trying again.")).toBeVisible({ timeout: 5000 });
});

test("a plan a teammate asked for is followed without its link", async ({ page, request }) => {
  const id = await campaignId(request);
  await startElsewhere(request, id);
  await openReady(page, `${origin}/campaigns/${id}`);
  await expect(progress(page)).toBeVisible();
  await connected(request);
  await job(request, { finish: true });
  await expect(finished(page)).toBeVisible({ timeout: 5000 });
});

test("the link of an earlier failed draft still follows the new one", async ({ page, request }) => {
  const id = await campaignId(request);
  await post(request, "/__stub/fail-next-plan");
  const first = await startElsewhere(request, id);
  await job(request, { finish: true });
  await startElsewhere(request, id);
  await openReady(page, `${origin}/campaigns/${id}?job=${first}`);
  await expect(progress(page)).toBeVisible();
  await connected(request);
  await job(request, { finish: true });
  await expect(finished(page)).toBeVisible({ timeout: 5000 });
});

test("the plan screen follows the draft too", async ({ page, request }) => {
  const id = await campaignId(request);
  await startElsewhere(request, id);
  await openReady(page, `${origin}/campaigns/${id}/plan`);
  await expect(progress(page)).toBeVisible();
  await expect(page.getByText("No plan yet")).toHaveCount(0);
  await connected(request);
  await job(request, { finish: true });
  await expect(page.getByRole("button", { name: /Approve/ }).first()).toBeVisible({ timeout: 5000 });
});

test("without live updates the page keeps checking by itself", async ({ page, request }) => {
  await post(request, "/__stub/events", { off: true });
  const id = await campaignId(request);
  await startElsewhere(request, id);
  await openReady(page, `${origin}/campaigns/${id}`);
  await expect(progress(page)).toBeVisible();
  await job(request, { finish: true });
  await expect(finished(page)).toBeVisible({ timeout: 10_000 });
  expect((await stream(request)).connects).toHaveLength(0);
});

test("a dropped connection picks up from the last update", async ({ page, request }) => {
  await drafting(page, request);
  await job(request, { status: "retrying" });
  await expect(progress(page).getByText("Trying again.")).toBeVisible();
  await post(request, "/__stub/events", { drop: true });
  await expect.poll(async () => (await stream(request)).connects.length, { timeout: 15_000 }).toBeGreaterThan(1);
  expect((await stream(request)).connects.at(-1)).toBe("1");
  await job(request, { finish: true });
  await expect(finished(page)).toBeVisible({ timeout: 5000 });
});

test("repeated updates do not cause repeated checks", async ({ page, request }) => {
  await drafting(page, request);
  await job(request, { status: "running" });
  await page.waitForTimeout(2500);
  const before = (await stream(request)).jobReads;
  await post(request, "/__stub/events", { repeat: 20 });
  await page.waitForTimeout(2500);
  expect((await stream(request)).jobReads - before).toBeLessThanOrEqual(1);
});

test("leaving the page closes the connection", async ({ page, request }) => {
  await drafting(page, request);
  await page.getByRole("link", { name: "Calendar" }).first().click();
  await expect(progress(page)).toHaveCount(0);
  await connected(request, 0);
});

test("switching business closes the connection and leaves the campaign", async ({ page, request }) => {
  await drafting(page, request);
  const { businessB } = loadFixtures();
  await post(request, "/__stub/p2-reset", { campaigns: 0 });
  await page.waitForFunction(() => window.Clerk?.loaded);
  await page.evaluate((organization) => window.Clerk!.setActive({ organization }), businessB.id);
  await expect(page.getByRole("heading", { name: "Campaign not found" })).toBeVisible();
  await connected(request, 0);
});

test("live updates need a signed-in member", async ({ playwright, request }) => {
  const visitor = await playwright.request.newContext();
  const answer = await visitor.get(`${origin}/live/events`, { maxRedirects: 0 });
  expect(answer.status()).toBe(401);
  await visitor.dispose();
  expect((await stream(request)).connects).toHaveLength(0);
});

test("signing out while a plan is drafted goes to sign-in", async ({ page, request }) => {
  const id = await drafting(page, request);
  await dropSession(page);
  await page.goto(`${origin}/campaigns/${id}`);
  await expect(page).toHaveURL(/\/sign-in/);
  await connected(request, 0);
});

test("losing access to the business while waiting is explained", async ({ page, request }) => {
  await drafting(page, request);
  await post(request, "/__stub/pending");
  await job(request, { status: "running" });
  await expect(page.getByRole("heading", { name: "Finishing setup for this business" })).toBeVisible();
  await expect(progress(page)).toHaveCount(0);
  await connected(request, 0);
});

test("a check that cannot get through says so, then recovers", async ({ page, request }) => {
  await post(request, "/__stub/events", { off: true });
  const id = await campaignId(request);
  await startElsewhere(request, id);
  await openReady(page, `${origin}/campaigns/${id}`);
  await expect(progress(page)).toBeVisible();
  await post(request, "/__stub/campaign-trouble", { fail: "detail" });
  await expect(progress(page).getByText("AdAura could not be reached. Checking again…")).toBeVisible({ timeout: 15_000 });
  await post(request, "/__stub/campaign-trouble");
  await job(request, { finish: true });
  await expect(finished(page)).toBeVisible({ timeout: 15_000 });
});

test("a slow draft is explained, and checking can be started again after a long wait", async ({ page, request }) => {
  await post(request, "/__stub/events", { off: true });
  const id = await campaignId(request);
  await startElsewhere(request, id);
  await page.clock.install();
  const firstCheck = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(id));
  await openReady(page, `${origin}/campaigns/${id}`);
  await expect(progress(page)).toBeVisible();
  await firstCheck;
  await page.clock.fastForward("01:40");
  await expect(progress(page).getByText("This is taking longer than usual.")).toBeVisible();
  await page.clock.fastForward("16:00");
  const again = progress(page).getByRole("button", { name: "Check again" });
  await expect(again).toBeVisible();
  await job(request, { finish: true });
  await again.click();
  await expect(finished(page)).toBeVisible();
});
