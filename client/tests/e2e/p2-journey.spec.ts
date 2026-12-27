import { expect, test, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose } from "./support/select";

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
  await panel.getByRole("button", { name: "Draft the plan" }).click();
  await expect(panel.getByLabel("Audience")).toBeVisible({ timeout: 20_000 });
  await panel.getByRole("link", { name: "Review full plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Review your campaign plan" })).toBeVisible();
  await page.getByRole("button", { name: "Approve plan" }).click();
  await expect(page.getByText("Plan approved.")).toBeVisible();
}

test("a first-time member reaches G1 through the guided journey", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { campaigns: 0, brandComplete: false } });
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("heading", { name: "Create your first campaign." })).toBeVisible();
  await page.getByRole("link", { name: "Start brand setup" }).click();
  await page.getByLabel("Brand name").fill("Noor Threads");
  await page.getByRole("radio", { name: "Ready-to-wear" }).check();
  await page.getByLabel("Product description").fill("Lawn suits");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Target audience").fill("Women 22-45");
  await page.getByLabel("Primary market").fill("Lahore");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: "English", exact: true }).check();
  await page.getByRole("radio", { name: "Elegant & warm" }).check();
  await page.getByRole("radio", { name: /^Studio/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Approximate monthly advertising budget").fill("150000");
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(/\/desk\?brand=complete/);

  await page.getByRole("link", { name: "Create campaign" }).first().click();
  await expect(page.getByText("From your last campaign")).toHaveCount(0);
  await page.getByLabel("Campaign name").fill("Lawn launch");
  await choose(page.getByLabel("Campaign objective"), "Traffic");
  await page.getByLabel("Product or collection").fill("Printed lawn");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("list", { name: "Campaign steps" })).toBeVisible();
  await draftAndApprove(page);
});

test("a returning member reaches G1 through fast launch from the calendar", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { campaigns: 3, brandComplete: true } });
  await page.goto(`${origin}/occasions`);
  await page.getByRole("link", { name: "Plan this campaign" }).click();
  await expect(page.getByText("Planning for Autumn edit launch.")).toBeVisible();
  await expect(page.getByText("From your last campaign").first()).toBeVisible();
  await page.getByLabel("Campaign name").fill("Autumn launch push");
  await page.getByRole("button", { name: "Create draft" }).click();
  // The occasion chosen on the calendar is preselected for the planner.
  const occasion = page.getByRole("region", { name: "Your proposed campaign" }).getByLabel("Occasion");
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
  await expect(page.getByLabel("Campaign objective")).toBeFocused();
  // The themed dropdown: arrow opens it, arrow moves past the placeholder, Enter picks and closes.
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "Select…" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "Awareness" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Campaign objective")).toBeFocused();
  await expect(page.getByLabel("Campaign objective")).toHaveText("Awareness");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Product or collection")).toBeFocused();
  await page.keyboard.type("Chiffon dupattas");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Campaign steps" })).toBeVisible();

  const draft = page.getByRole("button", { name: "Draft the plan" });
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
  await expect(page.getByText("Plan approved.")).toBeVisible();
});
