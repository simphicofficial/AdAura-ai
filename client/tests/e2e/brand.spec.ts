import { expect, test } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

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

test("three-step setup restores a browser draft and multiple categories", async ({ page }) => {
  await page.goto(`${origin}/onboarding`);
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Choose at least one product category to continue.")).toBeVisible();
  for (const name of ["Bags", "Footwear"]) await page.getByRole("checkbox", { name }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByRole("button", { name: "Save and finish later" }).click();
  await expect(page).toHaveURL(`${origin}/desk`);
  await page.goto(`${origin}/onboarding`);
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await expect(page.getByLabel("Brand name")).toHaveValue("Noor Threads");
  await page.getByRole("button", { name: "Back" }).click();
  for (const name of ["Bags", "Footwear"]) await expect(page.getByRole("checkbox", { name })).toBeChecked();
});

test("the sample caption updates and finishing leaves the server profile incomplete", async ({ page }) => {
  await page.goto(`${origin}/onboarding`);
  await page.getByRole("checkbox", { name: "Clothing" }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Step 3 of 3")).toBeVisible();
  await page.getByLabel("My own words").check();
  await page.getByLabel("Your sample caption").fill("A quiet arrival");
  await expect(page.locator("output")).toHaveText("A quiet arrival");
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(`${origin}/desk`, { timeout: 15000 });
  await expect(page.getByRole("link", { name: "Brand identity" })).toBeVisible();
});

test("a completed profile is edited on Brand profile and saves with confirmation", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
  await page.goto(`${origin}/desk`);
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

test("Product only and competitor names survive a reload locally", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
  await page.goto(`${origin}/brand?tab=creative`);
  const product = page.getByRole("radio", { name: /Product only/ });
  await product.check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/Product only on this browser/)).toBeVisible();
  await page.reload();
  await expect(product).toBeChecked();
  await page.goto(`${origin}/brand?tab=planning`);
  await page.getByRole("button", { name: "Add competitor" }).click();
  await page.getByLabel("Brand or website").fill("Local label");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Local label")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Local label")).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Local label")).toHaveCount(0);
});
