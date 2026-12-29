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

/** Makes a business active. Clerk loads after the page, and refuses the change until it has. */
export async function switchTo(page: Page, organizationId: string) {
  await page.waitForFunction(() => Boolean(window.Clerk?.loaded && window.Clerk.session));
  await page.evaluate((organization) => window.Clerk!.setActive({ organization }), organizationId);
}

/** Signs in with a server-side sign-in token, then makes `organizationId` the active business. */
export async function signInTo(page: Page, email: string, organizationId: string, baseURL?: string) {
  await page.goto(`${baseURL ?? ""}/sign-in`);
  await clerk.signIn({ page, emailAddress: email });
  await switchTo(page, organizationId);
  await page.goto(`${baseURL ?? ""}/desk`);
}

/**
 * Submits Clerk's sign-in or sign-up form and types the one-time code. The code field appears
 * before Clerk has finished sending the code, and a code typed in that gap is refused with "You
 * need to send a verification code before attempting to verify", so this waits for the send.
 */
export async function continueWithCode(page: Page) {
  const codeSent = page.waitForResponse(
    (response) => /\/prepare_(first_factor|verification)\b/.test(response.url()) && response.ok(),
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await codeSent;
  const first = page.getByRole("textbox").first();
  await expect(first).toBeVisible();
  await first.click();
  await page.keyboard.type(testCode);
}

/**
 * Opens a page and waits until its code runs, so the first click or chosen file is not lost. In a
 * development instance Clerk also renews its cookies while it starts, and a form sent in that moment
 * is answered as signed out. Clerk's own `loaded` helper fails when the page moves on while it waits, as a
 * campaign does to its current step.
 */
export async function openReady(page: Page, url: string) {
  await page.goto(url);
  await page.waitForFunction(() => window.Clerk?.loaded);
}

export { setupClerkTestingToken };

/** Signs out by dropping the cookies. An open page would let Clerk's script write them back, so leave it first. */
export async function dropSession(page: Page) {
  await page.goto("about:blank");
  await page.context().clearCookies();
}
