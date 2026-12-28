import { expect, test, type Page } from "@playwright/test";
import { creative, creativeState, seedCreative, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { control, origin } from "./support/plan-page";

// The fitting step (FR-042) against the stub API: ask, wait, reject, try again and accept.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const next = () => page.getByRole("complementary", { name: "Next step" });
const open = (id: string) => openReady(page, `${origin}/campaigns/${id}/fitting`);

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("a fitting is accepted after a look, and the ads come next", async ({ request }) => {
  const id = await seedCreative(request, "fitting");
  await open(id);
  await expect(page.getByRole("heading", { name: "Does the product look right?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Version 2, waiting for your decision" })).toBeAttached();
  await expect.poll(() => page.getByRole("img", { name: /Fitting version 2/ }).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
  await next().getByRole("button", { name: "Use this fitting" }).click();
  await expect(page).toHaveURL(/\/products$/);
  await open(id);
  await expect(page.getByRole("heading", { name: "This fitting is approved" })).toBeVisible();
  expect((await creativeState(request)).fittings).toEqual(["rejected", "accepted"]);
});

test("a rejected fitting can be made again, with progress, and is paid once", async ({ request }) => {
  await open(await seedCreative(request, "fitting"));
  await next().getByRole("button", { name: "Not right, reject it" }).click();
  await expect(page.getByRole("heading", { name: "Try another fitting" })).toBeVisible();
  await expect(next().getByRole("link", { name: "Continue to ads" })).toHaveCount(0);
  await control(request, "job", { hold: true });
  await next().getByRole("button", { name: "Try again for 4 credits" }).click();
  await expect(page.getByText("Fitting your product on the model")).toBeVisible();
  await expect(next().getByRole("button")).toHaveCount(0);
  await control(request, "job", { hold: false, finish: true });
  await expect(page.getByRole("heading", { name: /^Version 3/ })).toBeAttached();
  await expect(next().getByRole("button", { name: "Use this fitting" })).toBeVisible();
  expect((await creativeState(request)).credits).toBe(108);
});

test("a fitting that fails says why and costs nothing", async ({ request }) => {
  await open(await seedCreative(request, "fitting"));
  await creative(request, { failNext: "fitting" });
  await next().getByRole("button", { name: "Not right, reject it" }).click();
  await next().getByRole("button", { name: "Try again for 4 credits" }).click();
  await expect(page.getByRole("heading", { name: "The fitting was not made" })).toBeVisible();
  await expect(page.getByText("The image model returned an image that could not be used.")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(112);
});

test("a decision on a fitting whose inputs changed is refused and explained", async ({ request }) => {
  const id = await seedCreative(request, "fitting");
  await open(id);
  await creative(request, { clearModel: true, campaignId: id });
  await next().getByRole("button", { name: "Use this fitting" }).click();
  await expect(next().getByRole("alert")).toContainText("This changed since you opened it.");
  await expect(next().getByRole("link", { name: "Choose a model" })).toBeVisible();
  await expect(next().getByRole("button")).toHaveCount(0);
});

test("a Viewer sees the fitting without a decision", async ({ request }) => {
  await open(await seedCreative(request, "fitting", { role: "viewer" }));
  await expect(next().getByText("An Owner or Editor decides.")).toBeVisible();
  await expect(next().getByRole("button")).toHaveCount(0);
});
