import { expect, test, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// The technical plan's P2 acceptance: new and returning members reach G1 through distinct
// journeys (FR-031 guided, FR-032 fast launch), and the screens work from the keyboard.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

async function draftAndApprove(page: Page) {
  const panel = page.getByRole("region", { name: "Your proposed campaign" });
  await page.getByRole("button", { name: /^Draft plan/ }).click();
  await expect(panel.getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Review full plan" }).last().click();
  await expect(page.getByRole("heading", { level: 1, name: "Campaign plan." })).toBeVisible();
  await page.getByRole("button", { name: "Approve plan" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve plan" }).click();
  await expect(page.getByText("Plan approved.")).toBeVisible();
}

test("a first-time member reaches G1 through the guided journey", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { campaigns: 0, brandComplete: false } });
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("heading", { name: "Plan your first campaign" })).toBeVisible();
  await page.getByRole("link", { name: "Business details" }).click();
  await page.getByRole("checkbox", { name: "Clothing" }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(`${origin}/desk`, { timeout: 15000 });
  // Browser setup does not yet write the server brand required by G1.
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { campaigns: 0, brandComplete: true } });
  await page.reload();
  await page.getByRole("link", { name: "New campaign" }).first().click();
  await expect(page.getByText("From your last campaign")).toHaveCount(0);
  await page.getByLabel("Campaign name").fill("Lawn launch");
  await page.getByRole("radio", { name: /^Traffic/ }).check();
  await page.getByLabel("Product or collection").fill("Printed lawn");
  await page.getByRole("button", { name: "Save draft" }).last().click();
  await expect(page.getByRole("heading", { level: 1, name: "Campaign brief." })).toBeVisible();
  await draftAndApprove(page);
});

test("a returning member reaches G1 through fast launch from the calendar", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { campaigns: 3, brandComplete: true } });
  await page.goto(`${origin}/occasions`);
  await page.getByRole("link", { name: "Plan this campaign" }).click();
  await expect(page).toHaveURL(/\/campaigns\/new\?occasion=/);
  await expect(page.getByLabel("Occasion", { exact: true })).toContainText("Autumn edit launch · 30 Oct 2026");
  await expect(page.getByText("From your last campaign").first()).toBeVisible();
  await page.getByLabel("Campaign name").fill("Autumn launch push");
  await page.getByRole("button", { name: "Save draft" }).last().click();
  // The occasion chosen on the calendar is preselected for the planner.
  const occasion = page.getByLabel("Occasion", { exact: true });
  await expect(occasion).toContainText("Autumn edit launch · 30 Oct 2026");
  await draftAndApprove(page);
});

test("keyboard only: create a campaign and approve its plan", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { campaigns: 0, brandComplete: true } });
  await page.goto(`${origin}/campaigns/new`);
  // Wait for the page to hydrate, so the dropdown's keyboard handling is attached.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Campaign name").focus();
  await page.keyboard.type("Keyboard edit");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Product or collection")).toBeFocused();
  await page.keyboard.type("Chiffon dupattas");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Product description")).toBeFocused();
  await page.keyboard.press("Tab");
  // The objective is a radio group: an arrow moves to the next choice and picks it.
  await expect(page.getByRole("radio", { name: /^Sales/ })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: /^Traffic/ })).toBeChecked();
  await page.getByLabel("Campaign name").focus();
  // Enter saves a draft: it never spends a credit.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Campaign brief." })).toBeVisible();

  const draft = page.getByRole("button", { name: /^Draft plan/ });
  await draft.focus();
  // The shared focus outline: 2 px, solid, in the theme's --ring color.
  const focus = await draft.evaluate((el) => {
    const style = getComputedStyle(el);
    const probe = document.createElement("span");
    probe.style.color = "var(--ring)";
    document.body.append(probe);
    const ring = getComputedStyle(probe).color;
    probe.remove();
    return { color: style.outlineColor, ring, width: style.outlineWidth, style: style.outlineStyle };
  });
  expect(focus).toEqual({ color: focus.ring, ring: focus.ring, width: "2px", style: "solid" });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "Review full plan" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Review full plan" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Approve plan" }).focus();
  await page.keyboard.press("Enter");
  // The confirmation opens on Cancel, so a second Enter by mistake approves nothing.
  await expect(page.getByRole("dialog").getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Approve plan" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Plan approved.")).toBeVisible();
});
