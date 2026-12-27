import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose } from "./support/select";

// FR-092, FR-093 and FR-095 on the campaign list, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

async function reset(request: APIRequestContext, data: Record<string, unknown>) {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, ...data } });
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await reset(request, { campaigns: 3 });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

const list = (page: Page) => page.getByRole("list", { name: "Campaigns" });
const rows = (page: Page) => list(page).getByRole("listitem");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const metric = (page: Page, name: string) => page.getByRole("group", { name: "Campaign counts" }).getByRole("button", { name: new RegExp(`^${name}`) });

test("the sidebar opens the list, with each campaign's status and next step", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/campaigns`);
  await expect(page.getByRole("heading", { level: 1, name: "Your campaigns." })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  await expect(row(page, "Autumn edit")).toContainText("Needs approval");
  await expect(row(page, "Autumn edit").getByRole("link", { name: "Review plan" })).toHaveAttribute("href", /\/campaigns\/[^/]+\/plan$/);
  await expect(row(page, "Everyday elegance")).toContainText("Draft");
  await expect(row(page, "Winter textures").getByRole("link", { name: "Add product images" })).toHaveAttribute("href", /\/products$/);
  await expect(page.getByText("3 of 3 campaigns")).toBeVisible();
});

test("counts, status and search filter the list, survive a reload and can be cleared", async ({ page, request }) => {
  await reset(request, { campaigns: 3, delivered: true });
  await page.goto(`${origin}/campaigns`);
  await expect(metric(page, "All campaigns")).toContainText("6");
  await expect(metric(page, "Live")).toContainText("1");
  await expect(metric(page, "Needs approval")).toContainText("1");
  await expect(metric(page, "In progress")).toContainText("2");

  await metric(page, "Live").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Summer lawn")).toContainText("Live");
  await choose(page.getByRole("combobox", { name: "Filter by status" }), "Paused");
  await expect(row(page, "Eid formals")).toBeVisible();
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Eid formals")).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Search campaigns or products" });
  await search.fill("zzz");
  await expect(page.getByText("No matching campaigns")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(rows(page)).toHaveCount(6);
  await search.fill("khaddar");
  await expect(rows(page)).toHaveCount(1);
});

test("resume opens the campaign waiting for approval at its plan", async ({ page }) => {
  await page.goto(`${origin}/campaigns`);
  const focus = page.getByRole("region", { name: "Pick up where you left off" });
  await expect(focus).toContainText("Autumn edit · Emerald");
  await focus.getByRole("link", { name: "Review plan" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[^/]+\/plan$/);
});

test("the row menu shows details, and closing returns to the menu", async ({ page }) => {
  await page.goto(`${origin}/campaigns?status=approval`);
  const menu = page.getByRole("button", { name: "More actions for Autumn edit · Emerald" });
  await menu.click();
  await page.getByRole("menuitem", { name: "Show details" }).click();
  const details = page.getByRole("dialog", { name: "Campaign details" });
  await expect(details.getByText("Traffic")).toBeVisible();
  // The panel names the status as the list does: a waiting plan is not called a draft there.
  await expect(details.getByText("Status", { exact: true }).locator("..")).toHaveText("StatusNeeds approval");
  await expect(details.getByText("PKR 60,000")).toBeVisible();
  await expect(details.getByRole("heading", { name: "Status history" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(page).toHaveURL(/\/campaigns\?status=approval$/);
  await expect(menu).toBeFocused();
});

test("a business with no campaigns is asked to create the first one", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns`);
  await expect(page.getByText("Create your first campaign")).toBeVisible();
  await page.getByRole("link", { name: "Start a brief" }).click();
  await expect(page).toHaveURL(`${origin}/campaigns/new`);
});

test("a Viewer reads the list and cannot create", async ({ page, request }) => {
  await reset(request, { campaigns: 3, role: "viewer" });
  await page.goto(`${origin}/campaigns`);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole("link", { name: "New campaign" })).toHaveCount(0);
  await reset(request, { role: "owner" });
});

test("every campaign is counted, past the first page of fifty", async ({ page, request }) => {
  await reset(request, { campaigns: 60 });
  await page.goto(`${origin}/campaigns`);
  await expect(page.getByText("60 of 60 campaigns")).toBeVisible();
});

test("typing in the middle of a search keeps the cursor where it is", async ({ page }) => {
  await page.goto(`${origin}/campaigns`);
  const search = page.getByRole("searchbox", { name: "Search campaigns or products" });
  await search.pressSequentially("khddar");
  for (let i = 0; i < 4; i++) await search.press("ArrowLeft");
  await search.pressSequentially("a");
  await expect(search).toHaveValue("khaddar");
  await expect(rows(page)).toHaveCount(1);
});
