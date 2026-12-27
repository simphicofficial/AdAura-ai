import { expect, test, type APIRequestContext } from "@playwright/test";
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

test("the overview leaves the campaign list to the Campaigns page", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome to");
  await expect(page.getByRole("table", { name: "Campaigns" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "All campaigns" })).toHaveAttribute("href", "/campaigns");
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
