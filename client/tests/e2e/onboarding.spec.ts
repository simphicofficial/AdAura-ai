import { expect, type Page, test } from "@playwright/test";
import { createUser, deleteUser, invite, removeBusinessesOf } from "./support/clerk-admin";
import { clerkTestsEnabled, continueWithCode, loadFixtures, setupClerkTestingToken } from "./support/identity";

// D75: a new person goes from sign-up to the three steps, the loading screen and the dashboard. Clerk's own
// "create a business" screen is only for people who already have a business or an invitation.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";
const people: string[] = [];

async function newPerson(label: string) {
  const email = `e2e.${label}.${Date.now()}+clerk_test@example.com`;
  const { id } = await createUser(email);
  people.push(id);
  return email;
}

async function signIn(page: Page, email: string) {
  await page.goto(`${origin}/sign-in`);
  await page.getByLabel("Email address").fill(email);
  await continueWithCode(page);
}

const next = (page: Page) => page.getByRole("button", { name: "Continue", exact: true }).click();
const business = (page: Page) => page.getByRole("button", { name: "Open business switcher" });

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
});

test.afterAll(async () => {
  for (const id of people) {
    await removeBusinessesOf(id);
    await deleteUser(id);
  }
});

test("a new person goes through the three steps and the loading screen to the dashboard", async ({ page, request }) => {
  await signIn(page, await newPerson("setup"));
  await expect(page).toHaveURL(`${origin}/onboarding`);
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
  await page.getByRole("checkbox", { name: "Bags" }).check();
  await page.getByLabel("What makes your products special?").fill("Hand-stitched leather");
  await next(page);
  await expect(page.getByText("Step 2 of 3")).toBeVisible();

  // Nothing is lost when the page is opened again before the business has a name.
  await page.reload();
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await page.getByLabel("Brand name").fill("Zari House");
  await page.getByLabel("Who do you want to reach?").fill("Women who love handmade bags");
  await page.getByLabel("Primary market").fill("Lahore");
  await page.getByLabel("Monthly ad budget in USD").fill("300");
  await next(page);
  await expect(page.getByText("Step 3 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.getByRole("dialog", { name: "Preparing your workspace." })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/desk`);
  await expect(business(page)).toContainText("Zari House");
  const brand = await (await request.get(`${stubApi}/v1/brand`)).json();
  expect(brand).toMatchObject({ is_complete: true, fields: { brand_name: "Zari House", fashion_category: "Bags" } });
});

test("a new person can skip the setup, and does not see it again when they come back", async ({ page }) => {
  const email = await newPerson("skip");
  await signIn(page, email);
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
  await page.getByLabel("Your name").fill("Sana");
  await page.getByRole("link", { name: "Skip setup" }).click();
  await expect(page).toHaveURL(`${origin}/desk`);
  await expect(business(page)).toContainText("Sana’s business");

  await page.goto("about:blank");
  await page.context().clearCookies();
  await setupClerkTestingToken({ page });
  await signIn(page, email);
  await expect(page).toHaveURL(`${origin}/desk`);
  await expect(business(page)).toContainText("Sana’s business");
});

test("an invited person joins that business instead of setting up a new one", async ({ page, request }) => {
  const { businessA, owner } = loadFixtures();
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
  const email = await newPerson("invited");
  await invite(businessA.id, email, owner.id);
  await signIn(page, email);
  await expect(page).toHaveURL(`${origin}/select-business`);
  await expect(page.getByText(businessA.name)).toBeVisible();
  await page.getByRole("button", { name: "Join" }).click();
  await page.getByRole("button", { name: new RegExp(businessA.name) }).click();
  await expect(page).toHaveURL(`${origin}/desk`);
  await expect(business(page)).toContainText(businessA.name);
});
