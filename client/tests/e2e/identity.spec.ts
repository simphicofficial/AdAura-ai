import { expect, test, type Page } from "@playwright/test";
import { deleteUser, findUserByEmail } from "./support/clerk-admin";
import {
  clerkTestsEnabled,
  continueWithCode,
  loadFixtures,
  setupClerkTestingToken,
  signInTo,
  switchTo,
} from "./support/identity";

// FR-001 to FR-005 against the Clerk development instance and the running FastAPI service.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";

/** The sidebar names the open business, and the account card under it the member's role there. */
const expectWorkspace = (page: Page, business: string) => expect(page.getByRole("button", { name: "Open business switcher" })).toContainText(business);
const accountCard = (page: Page) => page.locator('[data-sidebar="footer"]');

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  // The stub starts with the business still being set up. The real API, where it is used, is not touched.
  await request.post(`${stubApi}/__stub/ready`);
});

test.describe("FR-001 sign-up", () => {
  const email = `e2e.signup.${Date.now()}+clerk_test@example.com`;

  test.afterAll(async () => {
    const user = await findUserByEmail(email);
    if (user) await deleteUser(user.id);
  });

  test("an address that is not an email shows a field error", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByLabel("Email address").fill("not-an-email");
    await page.getByRole("button", { name: "Continue", exact: true }).click();

    await expect(page).toHaveURL(/\/sign-up/);
    expect(await page.getByLabel("Email address").evaluate((field: HTMLInputElement) => field.validity.valid)).toBe(false);
  });

  for (const path of ["/sign-in", "/sign-up"])
    test(`${path} offers Google and an email code, never a password`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByLabel("Email address")).toBeVisible();
      await expect(page.getByRole("button", { name: /Google/ })).toBeVisible();
      await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);
      await expect(page.getByText(/password/i)).toHaveCount(0);
    });

  test("sign up with an emailed code lands on the three-step setup", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByLabel("Email address").fill(email);
    await continueWithCode(page);

    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business." })).toBeVisible();
  });
});

test("FR-002 signed-out deep link to /desk redirects to sign-in and returns after sign-in", async ({ page, request }) => {
  const { owner, businessA } = loadFixtures();
  await page.goto("/desk");
  await expect(page).toHaveURL(/\/sign-in\?redirect_url=.*desk/);

  await page.getByLabel("Email address").fill(owner.email);
  await continueWithCode(page);

  // Clerk may ask which business to open first; the owner belongs to two. This one is already set up.
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
  const chooser = page.getByRole("button", { name: new RegExp(businessA.name) });
  await page.waitForURL(/\/(desk|select-business)/);
  if (page.url().includes("/select-business")) {
    await chooser.click();
  }
  await expect(page).toHaveURL(/\/desk$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("FR-003 sign out returns to sign-in and /desk is no longer reachable", async ({ page }) => {
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id);
  await expectWorkspace(page, businessA.name);

  await page.getByRole("button", { name: "Open user menu" }).click();
  await page.getByRole("dialog", { name: "Account panel" }).getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  await page.goto("/desk");
  await expect(page).toHaveURL(/\/sign-in/);
});

test("FR-004 org switch shows the other business and its role", async ({ page }) => {
  const { owner, businessA, businessB } = loadFixtures();
  await signInTo(page, owner.email, businessA.id);
  await expectWorkspace(page, businessA.name);
  await expect(accountCard(page).getByText("Owner", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Open business switcher" }).click();
  await page.getByRole("menuitem", { name: new RegExp(businessB.name) }).click();

  await expectWorkspace(page, businessB.name);
  await expect(accountCard(page).getByText("Viewer", { exact: true })).toBeVisible();
});

test("FR-005 viewer does not see team management actions", async ({ page, request }) => {
  const { owner, businessA, businessB } = loadFixtures();

  // Start as the owner, whatever role an earlier test left in the stub.
  await request.post(`${stubApi}/__stub/p2-reset`, { data: {} });
  await signInTo(page, owner.email, businessA.id);
  await page.goto("/organization?tab=team");
  await expect(page.getByRole("button", { name: "Invite member" })).toBeVisible();

  await switchTo(page, businessB.id);
  // The real API reads the role from the business; the stub has one business and is told.
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { role: "viewer" } });
  await page.goto("/organization?tab=team");
  await expect(page.getByText("You have Viewer access. An Owner manages who is on the team.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Invite member" })).toHaveCount(0);
  await page.getByRole("list", { name: "Team members" }).getByRole("button").first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /Change role|Remove member/ })).toHaveCount(0);
});

test("keyboard reaches the sign-in form and opens the business switcher", async ({ page }) => {
  const { owner, businessA, businessB } = loadFixtures();
  await page.goto("/sign-in");
  const email = page.getByLabel("Email address");
  await expect(email).toBeVisible();
  for (let step = 0; step < 15 && !(await email.evaluate((node) => node === document.activeElement)); step++) {
    await page.keyboard.press("Tab");
  }
  await expect(email).toBeFocused();

  await signInTo(page, owner.email, businessA.id);
  const switcher = page.getByRole("button", { name: "Open business switcher" });
  await expect(switcher).toBeVisible();
  await switcher.focus();
  await expect(switcher).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: new RegExp(businessB.name) })).toBeVisible();
});

test("membership pending shows retry and recovers", async ({ page, request }) => {
  const { owner, businessA } = loadFixtures();
  // Port 3109 talks to the stub API, which answers 409 membership_pending until told otherwise.
  await request.post(`${stubApi}/__stub/pending`);
  await signInTo(page, owner.email, businessA.id, "http://localhost:3109");

  await expect(page.getByRole("heading", { name: "Finishing setup for this business" })).toBeVisible();
  await request.post(`${stubApi}/__stub/ready`);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Welcome/ })).toBeVisible();
});
