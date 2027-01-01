import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// D76: a tab visited in the last 30 seconds is shown without asking the server. These are the moments when
// the kept pages must go, against the stub API. That they are kept at all is in desk.spec.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

const openTab = (page: Page, tab: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: tab }).click();
const campaigns = (page: Page) => page.getByRole("list", { name: "Campaigns" }).getByRole("listitem");
const switcher = (page: Page) => page.getByRole("button", { name: "Open business switcher" });
const progress = (page: Page) => page.getByRole("heading", { name: "Getting started" }).locator("xpath=..");

/** Resolves when the page itself is asked for, and not only its loading screen ahead of a click. */
const askedFor = (page: Page, path: string) =>
  page.waitForRequest((request) => {
    const headers = request.headers();
    return new URL(request.url()).pathname === path && Boolean(headers.rsc) && !headers["next-router-prefetch"] && !headers["next-router-segment-prefetch"];
  });

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3 } });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("a deleted campaign is gone from the list that was open a moment ago", async ({ page }) => {
  await openTab(page, "Campaigns");
  await expect(campaigns(page)).toHaveCount(3);
  await campaigns(page).filter({ hasText: "Everyday elegance" }).getByRole("link").first().click();
  await page.getByRole("button", { name: "More actions" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Action").selectOption("Delete");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Delete campaign" }).click();
  await expect(page.getByText("Campaign deleted.")).toBeVisible();
  await expect(page).toHaveURL(`${origin}/campaigns`);
  await expect(campaigns(page)).toHaveCount(2);
});

/** Opens the brand setup from the overview and answers its first step. */
async function startSetup(page: Page, request: APIRequestContext) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: false } });
  await page.goto(`${origin}/desk`);
  await expect(progress(page)).toContainText("0 of 5");
  await page.locator('a[href^="/onboarding"]').first().click();
  await page.getByRole("checkbox", { name: "Bags" }).check();
  await page.getByLabel("What makes your products special?").fill("Hand-stitched leather");
}

test("the overview shows a finished setup at once", async ({ page, request }) => {
  await startSetup(page, request);
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await page.getByLabel("Brand name").fill("Zari House");
  await page.getByLabel("Who do you want to reach?").fill("Women who love handmade bags");
  await page.getByLabel("Primary market").fill("Lahore");
  await page.getByLabel("Monthly ad budget in USD").fill("300");
  await next.click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(`${origin}/desk`);
  // The business details and the brand identity are both done.
  await expect(progress(page)).toContainText("2 of 5");
  // The setup's own page, which sends a finished setup to Brand, has no say any more.
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(`${origin}/desk`);
});

test("the overview is read again after leaving the setup halfway", async ({ page, request }) => {
  await startSetup(page, request);
  const asked = askedFor(page, "/desk");
  await page.getByRole("button", { name: "Save and finish later" }).click();
  await asked;
  await expect(progress(page)).toContainText("0 of 5");
});

test("switching business never shows a page of the business before", async ({ page }) => {
  const { businessB } = loadFixtures();
  await openTab(page, "Campaigns");
  await expect(campaigns(page)).toHaveCount(3);
  await switcher(page).click();
  await page.getByRole("menuitem", { name: new RegExp(businessB.name) }).click();
  await expect(switcher(page)).toContainText(businessB.name);
  await expect(page).toHaveURL(`${origin}/desk`);
  // The stub gives both businesses the same campaigns, so the proof is that the page is asked for again.
  const asked = askedFor(page, "/campaigns");
  await openTab(page, "Campaigns");
  await asked;
});

test("nothing of the workspace can be opened after signing out", async ({ page }) => {
  await openTab(page, "Campaigns");
  await expect(campaigns(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Open user menu" }).click();
  await page.getByRole("dialog", { name: "Account panel" }).getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(campaigns(page)).toHaveCount(0);
});
