import { expect, test, type Page } from "@playwright/test";
import { signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { origin } from "./support/plan-page";

// On a small screen the sidebar is a modal drawer, and nothing outside it can be used. Clerk's account menu must
// therefore open inside it. Against the stub API, with the real Clerk.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const drawer = (page: Page) => page.getByRole("dialog", { name: "Sidebar" });

test.beforeEach(async ({ page, request }) => {
  await signInAsOwner(page, request);
});

async function openAccountMenu(page: Page) {
  await page.setViewportSize({ width: 390, height: 780 });
  await openReady(page, `${origin}/desk`);
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await drawer(page).getByRole("button", { name: "Open user menu" }).click();
}

test("a member signs out from the drawer on a small screen", async ({ page }) => {
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).or(page.getByRole("button", { name: "Sign out" })).click({ timeout: 10_000 });
  await expect(page).toHaveURL(/\/sign-in/);
});

test("a member can read and change the account from the drawer", async ({ page }) => {
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Manage account" }).or(page.getByRole("button", { name: "Manage account" })).click({ timeout: 10_000 });
  await page.getByRole("button", { name: "Update profile" }).click({ timeout: 10_000 });
  const name = page.getByLabel("First name");
  await name.fill("Typed here");
  await expect(name).toHaveValue("Typed here");
  await expect(name).toBeInViewport();
});

test("the account menu still works beside the sidebar on a wide screen", async ({ page }) => {
  await openReady(page, `${origin}/desk`);
  await page.getByRole("button", { name: "Open user menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).or(page.getByRole("button", { name: "Sign out" })).click({ timeout: 10_000 });
  await expect(page).toHaveURL(/\/sign-in/);
});
