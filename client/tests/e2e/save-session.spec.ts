import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { seedAds, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { campaignId, control, origin, stubApi } from "./support/plan-page";

// D80: Clerk cannot repair a missing session while something is saved. The page then stays with everything typed
// in it, says that the save did not go through, and a second try works. Against the stub API, with the real Clerk.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const notSaved = "Your sign-in was being renewed, so this did not go through.";

/** The next `times` saves sent from `path` leave without Clerk's cookies, as while its script renews them. */
async function missSession(page: Page, path: RegExp, times = 1) {
  const seen = { missed: 0 };
  await page.route((url) => url.origin === origin && path.test(url.pathname), async (route) => {
    const request = route.request();
    if (seen.missed >= times || request.method() !== "POST" || !request.headers()["next-action"]) return route.fallback();
    seen.missed += 1;
    await route.fulfill({ response: await route.fetch({ headers: { ...request.headers(), cookie: "none=1" }, maxRedirects: 0 }) });
  });
  return seen;
}

const campaigns = async (request: APIRequestContext) => (await (await request.get(`${stubApi}/__stub/campaigns`)).json()) as { count: number; createKeys: string[] };

test.beforeEach(async ({ page, request }) => {
  await signInAsOwner(page, request);
});

test("a new campaign keeps its brief and is saved once by the next try", async ({ page, request }) => {
  await control(request, "p2-reset", { brandComplete: true, campaigns: 0 });
  await openReady(page, `${origin}/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Festive edit");
  await page.getByLabel("Product or collection").fill("Velvet shawls");
  const seen = await missSession(page, /^\/campaigns\/new$/);
  const save = page.getByRole("button", { name: "Save draft" }).last();
  await save.click();
  await expect(page.locator("form").getByRole("alert")).toContainText(notSaved);
  expect(seen.missed).toBe(1);
  await expect(page).toHaveURL(`${origin}/campaigns/new`);
  await expect(page.getByLabel("Campaign name")).toHaveValue("Festive edit");
  await expect(page.getByLabel("Product or collection")).toHaveValue("Velvet shawls");
  expect((await campaigns(request)).count).toBe(0);
  await save.click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  expect((await campaigns(request)).count).toBe(1);
});

test("the brand profile keeps what was typed, however often the session is missing", async ({ page }) => {
  await openReady(page, `${origin}/brand`);
  await page.getByLabel("Brand name").fill("Noor Threads");
  const seen = await missSession(page, /^\/brand$/, 2);
  const save = page.getByRole("button", { name: "Save changes" });
  for (const tries of [1, 2]) {
    await save.click();
    await expect.poll(() => seen.missed).toBe(tries);
    await expect(page.getByRole("alert").filter({ hasText: notSaved })).toBeVisible();
    await expect(page.getByLabel("Brand name")).toHaveValue("Noor Threads");
  }
  await save.click();
  await expect(page.getByText("Brand profile saved")).toBeAttached();
  await page.reload();
  await expect(page.getByLabel("Brand name")).toHaveValue("Noor Threads");
});

test("a custom occasion keeps its fields", async ({ page }) => {
  await openReady(page, `${origin}/occasions`);
  await page.getByRole("button", { name: "Add occasion", exact: true }).click();
  const form = page.getByRole("form", { name: "Add occasion" });
  await form.getByLabel("Occasion name").fill("Summer sale");
  await form.getByLabel("Hashtags").fill("#SummerSale");
  await missSession(page, /^\/occasions$/);
  await form.getByRole("button", { name: "Save occasion" }).click();
  await expect(form.getByText(notSaved)).toBeVisible();
  await expect(form.getByLabel("Occasion name")).toHaveValue("Summer sale");
  await expect(form.getByLabel("Hashtags")).toHaveValue("#SummerSale");
  await form.getByRole("button", { name: "Save occasion" }).click();
  await expect(form).toHaveCount(0);
});

test("an ad text keeps its words", async ({ page, request }) => {
  const id = await seedAds(request, "selected");
  await openReady(page, `${origin}/campaigns/${id}/studio`);
  const text = page.getByRole("region", { name: "Ad text" });
  await text.getByRole("button", { name: "Edit text" }).click();
  await text.getByLabel("Headline").fill("Emerald, made to be noticed.");
  await missSession(page, /\/studio$/);
  await text.getByRole("button", { name: "Save text" }).click();
  await expect(text.getByRole("alert")).toContainText(notSaved);
  await expect(text.getByLabel("Headline")).toHaveValue("Emerald, made to be noticed.");
  await text.getByRole("button", { name: "Save text" }).click();
  await expect(text.getByText("Emerald, made to be noticed.")).toBeVisible();
});

test("a check on a plan being drafted does not send the member away", async ({ page, request }) => {
  await control(request, "job", { hold: true });
  await control(request, "events", { off: true });
  const address = `${origin}/campaigns/${await campaignId(request, "Everyday elegance")}`;
  await openReady(page, address);
  await page.getByRole("button", { name: /^Draft plan/ }).click();
  const progress = page.getByRole("region", { name: "Plan progress" });
  await expect(progress).toBeVisible();
  const checks: string[] = [];
  page.on("requestfinished", (sent) => void (sent.method() === "POST" && checks.push(sent.url())));
  const seen = await missSession(page, /^\/campaigns\/[0-9a-f-]{36}$/);
  await expect.poll(() => seen.missed, { timeout: 20_000 }).toBe(1);
  // The checks go on from the same page.
  const before = checks.length;
  await expect.poll(() => checks.length, { timeout: 20_000 }).toBeGreaterThan(before + 1);
  await expect(progress).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(new URL(address).pathname);
});
