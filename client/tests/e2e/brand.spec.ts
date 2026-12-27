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

test("skip saves the draft and the desk offers Resume at the recorded step", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  await page.getByRole("link", { name: "Start brand setup" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Tell us about your brand." })).toBeVisible();

  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByRole("radio", { name: "Ready-to-wear" }).check();
  await page.getByLabel("Product description").fill("Lawn suits");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Who should your ads reach?" })).toBeVisible();

  await page.getByRole("button", { name: "Save and finish later" }).click();
  await expect(page).toHaveURL(/\/desk\?brand=deferred/);
  await expect(page.getByText("Still needed:")).toBeVisible();

  await page.getByRole("link", { name: "Resume brand setup" }).click();
  await expect(page).toHaveURL(/\/onboarding\?step=2/);
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Brand name")).toHaveValue("Noor Threads");
});

test("required fields block Continue and finishing with gaps returns to the first gap", async ({ page }) => {
  await page.goto(`${origin}/onboarding?step=1`);
  await page.getByRole("button", { name: "Continue" }).click();
  // The browser's own validation keeps the member on the step.
  await expect(page).toHaveURL(/step=1/);

  await page.goto(`${origin}/onboarding?step=4`);
  await page.getByLabel("Approximate monthly advertising budget").fill("5000");
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(/step=1&check=1/);
  await expect(page.getByText("This field is required.").first()).toBeVisible();
});

test("a completed profile is edited on Brand profile and saves with confirmation", async ({ page }) => {
  await page.goto(`${origin}/onboarding?step=1`);
  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByRole("radio", { name: "Ready-to-wear" }).check();
  await page.getByLabel("Product description").fill("Lawn suits");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Target audience").fill("Women 22-45");
  await page.getByLabel("Primary market").fill("Lahore");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: "English", exact: true }).check();
  await page.getByRole("radio", { name: "Elegant & warm" }).check();
  await page.getByRole("radio", { name: /^Studio/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Approximate monthly advertising budget").fill("150000");
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(/\/desk\?brand=complete/);

  await page.getByRole("link", { name: "Brand profile" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Brand profile." })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Sample advertisement" }).getByText("Noor Threads")).toBeVisible();
  await page.getByRole("tab", { name: "Ad style" }).click();
  await expect(page.getByRole("tab", { name: "Ad style" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("radio", { name: /^Minimal & understated/ }).check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Brand profile saved" })).toBeVisible();

  // A second save must not be reported as stale: the page took the new revision.
  await page.getByRole("radio", { name: /^Elegant & warm/ }).check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Brand profile saved" })).toBeVisible();
  // The choice stays selected after saving.
  await expect(page.getByRole("radio", { name: /^Elegant & warm/ })).toBeChecked();
});
