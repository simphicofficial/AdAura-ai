import { expect, test } from "@playwright/test";

// Runs with or without Clerk keys: signed out, the workspace always sends you to sign-in.
test("a signed-out visitor to the workspace lands on sign-in", async ({ page }) => {
  await page.goto("/desk");

  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page).toHaveTitle("Sign in · AdAura");
  await expect(page.getByRole("heading", { level: 1, name: "Welcome back." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create an account →" })).toHaveAttribute(
    "href",
    "/sign-up",
  );
});
