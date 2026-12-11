import { expect, test, type APIRequestContext } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-092, FR-093, FR-095 and the FR-038 reminder card on the Campaign desk, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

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

test("a new business sees the empty state and Create campaign", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/desk`);
  await expect(page.getByText("No campaigns yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Create campaign" }).first()).toHaveAttribute("href", "/campaigns/new");
});

test("the list shows each campaign with status, placement and next step", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  const table = page.getByRole("table", { name: "Campaigns" });
  await expect(table.getByRole("row")).toHaveCount(4);
  const autumn = table.getByRole("row", { name: /Autumn edit/ });
  await expect(autumn.getByText("Draft", { exact: true })).toBeVisible();
  await expect(autumn.getByText("Facebook Feed")).toBeVisible();
  await expect(autumn.getByRole("link", { name: "Review plan" })).toHaveAttribute("href", /\/campaigns\/[^/]+\/plan$/);
  const everyday = table.getByRole("row", { name: /Everyday elegance/ });
  await expect(everyday.getByRole("link", { name: "Plan campaign" })).toBeVisible();
  const winter = table.getByRole("row", { name: /Winter textures/ });
  await expect(winter.getByText("Add product images")).toBeVisible();
  await expect(page.getByText("Showing 3 campaigns")).toBeVisible();
});

test("tabs and search filter the list and say when nothing matches", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  await page.getByRole("link", { name: "Needs review" }).click();
  const table = page.getByRole("table", { name: "Campaigns" });
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByRole("row", { name: /Autumn edit/ })).toBeVisible();

  await page.getByRole("link", { name: "All campaigns" }).click();
  await page.getByRole("searchbox", { name: "Search campaigns" }).fill("zzz");
  await page.getByRole("searchbox", { name: "Search campaigns" }).press("Enter");
  await expect(page.getByText("No campaigns match these filters.")).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page.getByRole("table", { name: "Campaigns" }).getByRole("row")).toHaveCount(4);
});

test("selecting a row opens the inspector with objective, brand version and history", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  // The campaign also appears on the "Campaigns by step" board; selecting happens in the table.
  await page.getByRole("table", { name: "Campaigns" }).getByRole("link", { name: "Autumn edit · Emerald" }).click();
  const inspector = page.getByRole("region", { name: "Autumn edit · Emerald" });
  await expect(inspector.getByText("Traffic")).toBeVisible();
  await expect(inspector.getByText("Brand version")).toBeVisible();
  await expect(inspector.getByText("v1", { exact: true })).toBeVisible();
  await expect(inspector.getByText("Facebook Feed")).toBeVisible();
  await expect(inspector.getByText("PKR 60,000")).toBeVisible();
  await expect(inspector.getByRole("heading", { name: "Status history" })).toBeVisible();
  await expect(inspector.getByRole("link", { name: "Review plan" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Autumn edit/ })).toHaveAttribute("aria-current", "true");

  await page.getByRole("table", { name: "Campaigns" }).getByRole("link", { name: "Everyday elegance" }).click();
  await expect(page.getByRole("region", { name: "Everyday elegance" }).getByText("No plan yet")).toBeVisible();
});

test("an incomplete brand shows the setup card and Create campaign stays available", async ({ page, request }) => {
  await reset(request, { campaigns: 0, brandComplete: false });
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("link", { name: "Start brand setup" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create campaign" }).first()).toHaveAttribute("href", "/campaigns/new");
});

test("the next occasion within 14 days is shown", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  const card = page.getByRole("region", { name: "Upcoming occasion" });
  await expect(card.getByText("Autumn edit launch")).toBeVisible();
  await expect(card.getByText("In 10 days")).toBeVisible();
  await expect(card.getByRole("link", { name: "View calendar" })).toHaveAttribute("href", "/occasions");
});
