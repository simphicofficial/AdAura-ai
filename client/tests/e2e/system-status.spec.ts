import { expect, test } from "@playwright/test";

test.use({ screenshot: "on" });

test("the workspace reads FastAPI health and supports a keyboard retry", async ({ page }) => {
  await page.goto("/status");
  await expect(page.getByRole("heading", { name: "Workspace status" })).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();

  // The logo comes first.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Check connection again" })).toBeFocused();
  const recheck = page.waitForRequest((request) => request.isNavigationRequest());
  await page.keyboard.press("Enter");
  await recheck;
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
});

test("an unreachable API leaves the narrow viewport usable", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("http://localhost:3108/status");
  await expect(page.getByText("Unavailable", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check connection again" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
