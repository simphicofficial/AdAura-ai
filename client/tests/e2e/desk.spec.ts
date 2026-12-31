import { expect, test, type APIRequestContext, type Locator } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-095 and the FR-038 reminder card on the overview, against the stub API. The list is in campaigns.spec.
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

test("a long business name stays inside the sidebar", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  const switcher = page.getByRole("button", { name: "Open business switcher" });
  await expect(switcher).toBeVisible();
  const { box, sidebar } = await switcher.evaluate((button) => {
    button.querySelector(".truncate")!.textContent = "Faizan's Embroidery and Formal Wear Organization";
    return { box: button.getBoundingClientRect().right, sidebar: button.closest('[data-slot="sidebar-header"]')!.getBoundingClientRect().right };
  });
  expect(box).toBeLessThanOrEqual(sidebar);
});

test("a tab visited a moment ago opens without asking the server again", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    const headers = request.headers();
    const early = headers["next-router-prefetch"] ?? headers["next-router-segment-prefetch"];
    if (headers.rsc && !early) asked.push(new URL(request.url()).pathname);
  });
  const open = async (tab: string, shown: Locator) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: tab }).click();
    await expect(shown).toBeVisible();
  };
  const campaigns = page.getByRole("heading", { level: 1, name: "Your campaigns." });
  await page.goto(`${origin}/desk`);
  await open("Campaigns", campaigns);
  await open("Overview", page.getByRole("heading", { level: 1, name: /Welcome back/ }));
  await open("Campaigns", campaigns);
  expect(asked).toEqual(["/campaigns"]);
});

test("the overview leaves the campaign list to the Campaigns page", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome back");
  await expect(page.locator(".campaign-row")).toHaveCount(3);
  await expect(page.getByRole("table", { name: "Campaigns" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View all" })).toHaveAttribute("href", "/campaigns");
});

test("an incomplete brand shows the setup card and New campaign stays available", async ({ page, request }) => {
  await reset(request, { campaigns: 0, brandComplete: false });
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("link", { name: "Business details" })).toBeVisible();
  await expect(page.getByRole("link", { name: "New campaign" }).first()).toHaveAttribute("href", "/campaigns/new");
});

test("the next occasion within 14 days is shown", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  const card = page.getByRole("region", { name: "Upcoming occasion" });
  await expect(page.locator(".dash-head + .occasion-notice + .metrics")).toBeVisible();
  await expect(card.getByText("Autumn edit launch")).toBeVisible();
  await expect(card.getByText("In 10 days")).toBeVisible();
  await expect(card.getByRole("link", { name: "View calendar" })).toHaveAttribute("href", "/occasions");
});

test("a single campaign is featured and months are keyboard navigable", async ({ page, request }) => {
  await reset(request, { campaigns: 1 });
  await page.goto(`${origin}/desk`);
  await expect(page.locator(".featured-single").getByRole("link")).toHaveAttribute("href", /^\/campaigns\//);
  const calendar = page.getByRole("region", { name: "Occasion calendar" });
  const month = calendar.getByRole("status");
  const initial = await month.innerText();
  await calendar.getByRole("button", { name: "Next month" }).press("Enter");
  await expect(month).not.toHaveText(initial);
  await calendar.getByRole("button", { name: "Previous month" }).press("Enter");
  await expect(month).toHaveText(initial);
});

test("the landing page retains the signed-in workspace across reloads", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome");
  await page.goto(origin);
  const dashboard = page.locator("header").getByRole("link", { name: "Dashboard" });
  await expect(dashboard).toHaveAttribute("href", "/desk");
  await page.reload();
  await expect(dashboard).toBeVisible();
  await expect(page.locator('a[href="/sign-in"], a[href="/sign-up"]')).toHaveCount(0);
  await dashboard.click();
  await expect(page).toHaveURL(`${origin}/desk`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome");
});
