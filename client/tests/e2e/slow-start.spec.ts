import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// D79: the live API sleeps after a quiet time and needs about a minute to start. The website wakes it while
// somebody signs in, and explains a wait that is longer than usual. Against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

const asleep = (request: APIRequestContext, ms: number) => request.post(`${stubApi}/__stub/asleep`, { data: { ms } });
const notice = (page: Page) => page.getByRole("heading", { name: "Getting AdAura ready." });
const welcome = (page: Page) => page.getByRole("heading", { level: 1, name: /^Welcome back/ });

test.beforeEach(async ({ page }) => {
  await setupClerkTestingToken({ page });
});

test.afterEach(async ({ request }) => {
  await asleep(request, 0);
});

async function signedIn(page: Page, request: APIRequestContext) {
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3 } });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
  await expect(welcome(page)).toBeVisible();
}

test("a dashboard opened while the service starts says so, and then opens by itself", async ({ page, request }) => {
  await signedIn(page, request);
  await asleep(request, 11_000);
  // Until the service answers, this page is not complete and runs none of its code.
  await page.goto(`${origin}/desk`, { waitUntil: "commit" });
  await expect(page.getByText("Loading your workspace…")).toBeAttached();
  await expect(notice(page)).toBeVisible({ timeout: 9_000 });
  await expect(page.getByText("Your page opens by itself.")).toBeVisible();
  await expect(welcome(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("a tab opened while the service starts says so, but not during a usual wait", async ({ page, request }) => {
  await signedIn(page, request);
  const open = (tab: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: tab }).click();

  await asleep(request, 3_000);
  await open("Brand");
  await expect(page.getByText("Loading your brand profile…")).toBeAttached();
  await page.waitForTimeout(2_000);
  await expect(notice(page)).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await asleep(request, 11_000);
  await open("Campaigns");
  await expect(notice(page)).toBeVisible({ timeout: 9_000 });
  await expect(page.getByRole("list", { name: "Campaigns" }).getByRole("listitem")).toHaveCount(3);
  await expect(notice(page)).toHaveCount(0);
});

test("opening sign-in wakes the service, and the form does not wait for it", async ({ page, request }) => {
  await asleep(request, 20_000);
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect.poll(async () => (await (await request.get(`${stubApi}/__stub/asleep`)).json()).asked).toEqual(["/health"]);
});
