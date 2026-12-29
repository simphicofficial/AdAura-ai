import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-016 to FR-019 screens against the stub API on port 3109, which keeps one brand profile in
// memory and applies the API's save rules. The real API rules are covered by the API tests.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

const saved = async (request: APIRequestContext) => (await (await request.get(`${stubApi}/v1/brand`)).json()) as { fields: Record<string, string>; setup_state: string; is_complete: boolean };
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();

/** Fills the first two steps, up to the ad style. */
async function reachStyle(page: Page) {
  await openReady(page, `${origin}/onboarding`);
  for (const name of ["Bags", "Footwear"]) await page.getByRole("checkbox", { name }).check();
  await page.getByLabel("What makes your products special?").fill("Hand-stitched leather, made in Lahore");
  await next(page);
  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByLabel("Who do you want to reach?").fill("Shoppers looking for everyday bags");
  await page.getByLabel("Primary market").fill("Lahore, Pakistan");
  await page.getByLabel("Monthly ad budget in USD").fill("150,000");
  await next(page);
  await expect(page.getByText("Step 3 of 3")).toBeVisible();
}

test("each setup step says what is missing before it goes on", async ({ page, request }) => {
  await openReady(page, `${origin}/onboarding`);
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
  await next(page);
  await expect(page.getByText("Choose at least one product category to continue.")).toBeVisible();
  await page.getByRole("checkbox", { name: "Bags" }).check();
  await next(page);
  await expect(page.getByText("Describe what you sell to continue.")).toBeVisible();
  await page.getByLabel("What makes your products special?").fill("Leather bags");
  await next(page);
  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByLabel("Who do you want to reach?").fill("Everyone");
  await page.getByLabel("Primary market").fill("Lahore");
  await page.getByLabel("Monthly ad budget in USD").fill("a lot");
  await next(page);
  await expect(page.getByText("Enter your monthly ad budget as a number to continue.")).toBeVisible();
  expect((await saved(request)).fields.brand_name).toBeUndefined();
});

test("setup that is left is saved to the business and opens again where it was", async ({ page, request }) => {
  await openReady(page, `${origin}/onboarding`);
  for (const name of ["Bags", "Footwear"]) await page.getByRole("checkbox", { name }).check();
  await page.getByLabel("What makes your products special?").fill("Hand-stitched leather");
  await next(page);
  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByRole("button", { name: "Save and finish later" }).click();
  await expect(page).toHaveURL(`${origin}/desk`);
  expect(await saved(request)).toMatchObject({ setup_state: "deferred", fields: { brand_name: "Noor Threads", fashion_category: "Footwear, Bags" } });

  // The answers come from the business, so another browser has them too.
  await page.evaluate(() => localStorage.clear());
  await openReady(page, `${origin}/onboarding?resume=1`);
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await expect(page.getByLabel("Brand name")).toHaveValue("Noor Threads");
  await page.getByRole("button", { name: "Back" }).click();
  for (const name of ["Bags", "Footwear"]) await expect(page.getByRole("checkbox", { name })).toBeChecked();
});

test("finishing the setup completes the brand profile", async ({ page, request }) => {
  await reachStyle(page);
  await page.getByLabel("My own words").check();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.getByText("Write a line in your own style to continue.")).toBeVisible();
  await page.getByLabel("Your sample caption").fill("A quiet arrival");
  await expect(page.locator("output")).toHaveText("A quiet arrival");
  await page.getByRole("radio", { name: "Promotional" }).check();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(`${origin}/desk`, { timeout: 15000 });
  expect(await saved(request)).toMatchObject({
    is_complete: true,
    fields: { monthly_budget: "150000", copy_language: "english", brand_voice: "Write like: A quiet arrival", visual_treatment: "promotional" },
  });
  // A finished setup is changed on the Brand page.
  await openReady(page, `${origin}/onboarding?resume=1`);
  await expect(page).toHaveURL(`${origin}/brand`);
  await expect(page.getByLabel("Brand name")).toHaveValue("Noor Threads");
});

test("a setup that could not be saved says so and keeps the answers", async ({ page, request }) => {
  await reachStyle(page);
  // A teammate saves the profile meanwhile.
  const { revision } = (await (await request.get(`${stubApi}/v1/brand`)).json()) as { revision: number };
  await request.put(`${stubApi}/v1/brand`, { data: { action: "save", expected_revision: revision, fields: { brand_name: "Changed" } } });
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.getByText("The brand profile changed since you opened this page.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(`${origin}/onboarding`);
});

test("a completed profile is edited on Brand profile and saves with confirmation", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
  await openReady(page, `${origin}/desk`);
  await page.getByRole("link", { name: "Edit profile" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Brand profile." })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Sample advertisement" }).getByText("Noor Threads")).toBeVisible();
  await page.getByRole("tab", { name: "Ad style" }).click();
  await expect(page.getByRole("tab", { name: "Ad style" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("radio", { name: /^Minimal/ }).check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Brand profile saved" })).toBeVisible();

  // A second save must not be reported as stale: the page took the new revision.
  await page.getByRole("radio", { name: /^Elegant and warm/ }).check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Brand profile saved" })).toBeVisible();
  // The choice stays selected after saving.
  await expect(page.getByRole("radio", { name: /^Elegant and warm/ })).toBeChecked();
});

test("the picture style is saved to the business, and competitor names stay in the browser", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
  await openReady(page, `${origin}/brand?tab=creative`);
  await page.getByRole("radio", { name: /Promotional/ }).check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Brand profile saved" })).toBeVisible();
  expect((await saved(request)).fields.visual_treatment).toBe("promotional");
  await openReady(page, `${origin}/brand?tab=planning`);
  await page.getByRole("button", { name: "Add competitor" }).click();
  await page.getByLabel("Brand or website").fill("Local label");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Local label")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Local label")).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Local label")).toHaveCount(0);
});
