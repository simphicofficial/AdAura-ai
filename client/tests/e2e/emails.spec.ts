import { expect, test, type APIRequestContext } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// Occasion emails (D56): the link that stops them, each member's choice, and where links lead.
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";
const token = "stub-unsubscribe-token-000001";

const stub = (request: APIRequestContext, state: Record<string, unknown> = {}) => request.post(`${stubApi}/__stub/email`, { data: state });
const isOn = async (request: APIRequestContext) => (await (await request.get(`${stubApi}/v1/email-preferences`)).json()).occasions as boolean;

test.beforeEach(({ request }) => stub(request));

test("opening the link asks first, and the button stops the emails without signing in", async ({ page, request }) => {
  await page.goto(`${origin}/unsubscribe?token=${token}`);
  await expect(page.getByRole("heading", { name: "Stop occasion emails?" })).toBeVisible();
  expect(await isOn(request)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Stop these emails" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Occasion emails are off" })).toBeVisible();
  await expect(page.getByText("Noor Threads")).toBeVisible();
  expect(await isOn(request)).toBe(false);
});

test("a failed save is never shown as done, and can be tried again", async ({ page, request }) => {
  await stub(request, { failures: 2 });
  await page.goto(`${origin}/unsubscribe?token=${token}`);
  await page.getByRole("button", { name: "Stop these emails" }).click();
  await expect(page.getByText("We could not save this, so the emails are still on.")).toBeVisible();
  await page.getByRole("button", { name: "Stop these emails" }).click();
  await expect(page.getByRole("heading", { name: "Occasion emails are off" })).toBeVisible();
});

test("a broken link explains what to do on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${origin}/unsubscribe`);
  await expect(page.getByRole("heading", { name: "This link does not work" })).toBeVisible();
  await page.goto(`${origin}/unsubscribe?token=${"x".repeat(43)}`);
  await page.getByRole("button", { name: "Stop these emails" }).click();
  await expect(page.getByRole("heading", { name: "This link does not work" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("the button in a mail program works with one empty POST", async ({ request }) => {
  const url = `${origin}/api/email/unsubscribe?token=${token}`;
  const opened = await request.get(url, { maxRedirects: 0 });
  expect(opened.headers().location).toContain(`/unsubscribe?token=${token}`);
  expect(await isOn(request)).toBe(true);
  const form = { "List-Unsubscribe": "One-Click" };
  // The API was asleep for the first try.
  await stub(request, { failures: 1 });
  const stopped = await request.post(url, { form });
  expect([stopped.status(), await stopped.text()]).toEqual([200, ""]);
  expect(await isOn(request)).toBe(false);
  expect((await request.post(`${origin}/api/email/unsubscribe?token=${"x".repeat(43)}`, { form })).status()).toBe(404);
  await stub(request, { failures: 2 });
  expect((await request.post(url, { form })).status()).toBe(503);
});

test.describe("signed in", () => {
  test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

  test.beforeEach(async ({ page, request }) => {
    await setupClerkTestingToken({ page });
    await request.post(`${stubApi}/__stub/ready`);
    await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
    const { owner, businessA } = loadFixtures();
    await signInTo(page, owner.email, businessA.id, origin);
  });

  test("the choice is saved, and goes back when it was not", async ({ page, request }) => {
    await page.goto(`${origin}/organization`);
    const choice = page.getByRole("switch", { name: /Occasions coming up/ });
    await expect(choice).toBeChecked();
    await choice.click();
    await expect(page.getByText("Saved.")).toBeVisible();
    expect(await isOn(request)).toBe(false);
    await page.reload();
    await expect(choice).not.toBeChecked();

    await stub(request, { occasions: false, failures: 1 });
    await choice.click();
    await expect(page.getByText("This service is not available. Try again.")).toBeVisible();
    await expect(choice).not.toBeChecked();
  });

  test("the page says when no email would arrive", async ({ page, request }) => {
    const states: [Record<string, unknown>, string][] = [
      [{ sending: false }, "Emails are not switched on yet."],
      [{ address_blocked: true }, "Emails to your address came back or were marked as spam"],
      [{ can_receive: false }, "These emails go to Owners and Editors"],
    ];
    for (const [state, words] of states) {
      await stub(request, state);
      await page.goto(`${origin}/organization`);
      await expect(page.getByText(words)).toBeVisible();
    }
    await expect(page.getByRole("switch", { name: /Occasions coming up/ })).toBeDisabled();
  });

  test("a link in an email opens its business with the occasion chosen", async ({ page, request }) => {
    const { businessB } = loadFixtures();
    const { occasions } = await (await request.get(`${stubApi}/v1/occasions`)).json();
    // Not the first one: the calendar chooses that by itself.
    const wanted = occasions[occasions.length - 1];
    const to = `/occasions?occasion=${wanted.occasion_id}&occurrence=${wanted.occurrence}`;
    await page.goto(`${origin}/open?${new URLSearchParams({ business: businessB.id, to })}`);
    await expect(page).toHaveURL(`${origin}${to}`);
    await expect(page.getByRole("region", { name: "Your timing plan" }).getByRole("heading", { name: wanted.name })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Open business switcher" })).toContainText(businessB.name);
  });

  test("a link cannot lead to another site, and a business you left is skipped", async ({ page }) => {
    const { businessA } = loadFixtures();
    await page.goto(`${origin}/open?${new URLSearchParams({ business: businessA.id, to: "https://evil.example/occasions" })}`);
    await expect(page).toHaveURL(`${origin}/desk`);
    await page.goto(`${origin}/open?${new URLSearchParams({ business: "org_notmine", to: "/notifications" })}`);
    await expect(page).toHaveURL(`${origin}/notifications`);
  });
});
