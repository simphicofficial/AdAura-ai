import { expect, test, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

// D78: Clerk repairs a missing session only on a full page load, not on a change of tabs. A tab that finds no
// session therefore loads again in full. Against the stub API, with the real Clerk.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

const openTab = (page: Page, tab: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: tab }).click();
const campaigns = (page: Page) => page.getByRole("list", { name: "Campaigns" }).getByRole("listitem");
const rejected = (page: Page) => page.getByRole("heading", { name: "The campaign API did not accept your session" });

/** The next change of tabs to `path` leaves without Clerk's cookies, as while its script renews them. */
async function missSessionOnce(page: Page, path: RegExp) {
  const seen = { missed: 0 };
  await page.route((url) => url.origin === origin && path.test(url.pathname), async (route) => {
    const headers = route.request().headers();
    const opensPage = headers.rsc && !headers["next-router-prefetch"] && !headers["next-router-segment-prefetch"];
    if (seen.missed || !opensPage) return route.fallback();
    seen.missed += 1;
    await route.fulfill({ response: await route.fetch({ headers: { ...headers, cookie: "none=1" }, maxRedirects: 0 }) });
  });
  return seen;
}

/**
 * Every page shown since, to tell one visit to sign-in from going around in a circle. Clerk tidies its own address
 * after it opens, which is still the same visit.
 */
function watchAddresses(page: Page) {
  const paths: string[] = [];
  page.on("framenavigated", (frame) => {
    const path = new URL(frame.url()).pathname;
    if (frame === page.mainFrame() && path !== paths.at(-1)) paths.push(path);
  });
  return paths;
}

/** A circle turns several times a second, so two quiet seconds show that there is none. */
async function expectSettled(page: Page, paths: string[], url: string | RegExp) {
  await expect(page).toHaveURL(url);
  await page.waitForTimeout(2000);
  await expect(page).toHaveURL(url);
  expect(paths.filter((path) => path === "/sign-in").length, paths.join(" ")).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3 } });
  await request.post(`${stubApi}/__stub/strict`, { data: { on: true } });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test.afterEach(async ({ request }) => {
  await request.post(`${stubApi}/__stub/strict`, { data: { on: false } });
  await request.post(`${stubApi}/__stub/refused-session`, { data: { paths: [] } });
});

test("a session missing for a moment does not cost the Brand tab", async ({ page }) => {
  await openReady(page, `${origin}/desk`);
  const seen = await missSessionOnce(page, /^\/brand$/);
  const paths = watchAddresses(page);
  await openTab(page, "Brand");
  await expect.poll(() => seen.missed).toBe(1);
  await expectSettled(page, paths, `${origin}/brand`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(rejected(page)).toHaveCount(0);
});

test("a session missing for a moment does not cost the Campaigns tab or a campaign", async ({ page }) => {
  await openReady(page, `${origin}/desk`);
  const paths = watchAddresses(page);
  const list = await missSessionOnce(page, /^\/campaigns$/);
  await openTab(page, "Campaigns");
  await expect(campaigns(page)).toHaveCount(3);
  expect(list.missed).toBe(1);
  // The page has loaded again: a click before its code runs would be another full load.
  await page.waitForFunction(() => window.Clerk?.loaded);

  const one = await missSessionOnce(page, /^\/campaigns\/[0-9a-f-]{36}/);
  await campaigns(page).filter({ hasText: "Everyday elegance" }).getByRole("link").first().click();
  await expect.poll(() => one.missed).toBe(1);
  await expectSettled(page, paths, /\/campaigns\/[0-9a-f-]{36}/);
  await expect(page.getByText("Everyday elegance").first()).toBeVisible();
  await expect(rejected(page)).toHaveCount(0);
});

test("a session missing for a moment does not cost the setup", async ({ page, request }) => {
  await openReady(page, `${origin}/desk`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: false } });
  const seen = await missSessionOnce(page, /^\/onboarding$/);
  const paths = watchAddresses(page);
  // Clerk itself opens the setup like this after a sign-in.
  await page.evaluate(() => void window.Clerk!.navigate("/onboarding"));
  await expect.poll(() => seen.missed).toBe(1);
  await expectSettled(page, paths, `${origin}/onboarding`);
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
});

test("a session missing for a moment does not cost the way from the setup to the workspace", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: false } });
  await openReady(page, `${origin}/onboarding?resume=1`);
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
  const seen = await missSessionOnce(page, /^\/desk$/);
  const paths = watchAddresses(page);
  await page.evaluate(() => void window.Clerk!.navigate("/desk"));
  await expect.poll(() => seen.missed).toBe(1);
  await expectSettled(page, paths, `${origin}/desk`);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("a session that has ended leads to sign-in from the next tab, and back to it", async ({ page }) => {
  await openReady(page, `${origin}/desk`);
  const paths = watchAddresses(page);
  // The open page still believes in its session, and Clerk's script would write the cookies back.
  await page.evaluate(() => Object.defineProperty(document, "cookie", { get: () => "", set: () => undefined }));
  await page.context().clearCookies();
  await openTab(page, "Campaigns");
  await expectSettled(page, paths, `${origin}/sign-in?redirect_url=${encodeURIComponent(`${origin}/campaigns`)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
});

test("a session that the service refuses is explained, and the page does not load again", async ({ page, request }) => {
  await openReady(page, `${origin}/desk`);
  await request.post(`${stubApi}/__stub/refused-session`, { data: { paths: ["/v1/brand", "/v1/brand"], code: "session_invalid" } });
  let loads = 0;
  page.on("request", (each) => (loads += Number(each.isNavigationRequest() && each.frame() === page.mainFrame())));
  await openTab(page, "Brand");
  await expect(rejected(page)).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(rejected(page)).toBeVisible();
  expect(loads).toBe(0);
});
