import { readFileSync } from "node:fs";
import { clerk, setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, type Page } from "@playwright/test";
import type { IdentityFixtures } from "./clerk-admin";

export const fixturesFile = "playwright/.clerk/fixtures.json";
/** Clerk's fixed verification code for +clerk_test addresses in a development instance. */
export const testCode = "424242";

export function clerkTestsEnabled(): boolean {
  return Boolean(process.env.CLERK_SECRET_KEY && process.env.CLERK_PUBLISHABLE_KEY);
}

export function loadFixtures(): IdentityFixtures {
  return JSON.parse(readFileSync(fixturesFile, "utf8")) as IdentityFixtures;
}

/** Signs in with a server-side sign-in token, then makes `organizationId` the active business. */
export async function signInTo(page: Page, email: string, organizationId: string, baseURL?: string) {
  await page.goto(`${baseURL ?? ""}/sign-in`);
  await clerk.signIn({ page, emailAddress: email });
  await page.waitForFunction(() => Boolean(window.Clerk?.session));
  await page.evaluate(
    (organization) => window.Clerk!.setActive({ organization }),
    organizationId,
  );
  await page.goto(`${baseURL ?? ""}/desk`);
}

/** Types Clerk's one-time code into its segmented input. */
export async function enterCode(page: Page) {
  const first = page.getByRole("textbox").first();
  await expect(first).toBeVisible();
  await first.click();
  await page.keyboard.type(testCode);
}

export { setupClerkTestingToken };
