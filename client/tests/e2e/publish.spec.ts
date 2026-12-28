import { expect, test, type Page } from "@playwright/test";
import { creativeState, seedAds, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { origin } from "./support/plan-page";

// Publish as in the prototype. The API has no publishing yet: the schedule stays in the browser, and the screen says so.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const open = (id: string) => openReady(page, `${origin}/campaigns/${id}/publish`);
const generate = () => page.getByRole("button", { name: "Generate posting schedule" }).click();
const final = () => page.getByRole("region", { name: "Final approval" });

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("an ad that is not approved cannot be scheduled", async ({ request }) => {
  await page.goto(`${origin}/campaigns/${await seedAds(request, "selected")}/publish`);
  await expect(page.getByRole("heading", { name: "Approve your ad first." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate posting schedule" })).toHaveCount(0);
});

test("a schedule splits the whole budget, checks the ad and says that nothing was sent", async ({ request }) => {
  const id = await seedAds(request, "approved");
  await open(id);
  await page.getByRole("button", { name: "PKR 20,000" }).click();
  await generate();
  await expect(page.getByText(/^Facebook · \d+ posts$/).locator("..")).toContainText("PKR 10,000");
  await page.getByRole("button", { name: /Discovery/ }).click();
  await expect(page.getByText(/^Facebook · \d+ posts$/).locator("..")).toContainText("PKR 7,000");
  await expect(page.getByRole("region", { name: "Campaign score" })).toContainText("out of 100");
  const submit = final().getByRole("button", { name: "Validate & schedule" });
  await expect(submit).toBeDisabled();
  await final().getByRole("checkbox").check();
  await submit.click();
  // No product link yet, so the check stops here.
  await expect(final().getByText("Destination").locator("..")).toContainText("Needs attention");

  await openReady(page, `${origin}/campaigns/${id}/products?edit=content`);
  await page.getByLabel("Destination link").fill("https://shop.example.com");
  await open(id);
  await final().getByRole("checkbox").check();
  await final().getByRole("button", { name: "Validate & schedule" }).click();
  await expect(page.getByText("Validation passed · Not sent to Meta yet")).toBeVisible();
  await expect(page.getByText("No ads or payments were sent to Meta.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Validation passed · Not sent to Meta yet")).toBeVisible();
  await page.getByRole("button", { name: "End campaign" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End campaign" }).click();
  await expect(page.getByText("No further posts will run.")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(112);
});

test("a post is moved inside the campaign dates only", async ({ request }) => {
  await open(await seedAds(request, "approved"));
  await generate();
  const post = page.getByRole("region", { name: "Posting calendar" }).getByRole("button", { name: /Planned/ }).first();
  await post.click();
  const dialog = page.getByRole("dialog", { name: "Reschedule post" });
  await dialog.getByLabel("Time").fill("09:30");
  await dialog.getByRole("button", { name: "Save time" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("region", { name: "Posting calendar" }).getByRole("button", { name: /09:30/ })).toHaveCount(1);
});

test("a Viewer reads the plan and schedules nothing", async ({ request }) => {
  await open(await seedAds(request, "approved", { role: "viewer" }));
  await expect(page.getByRole("heading", { name: "Budget & dates" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate posting schedule" })).toHaveCount(0);
  await expect(page.getByLabel(/Total campaign budget/)).toBeDisabled();
});
