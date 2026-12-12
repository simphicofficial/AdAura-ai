import { expect, test, type APIRequestContext } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose, postedValue } from "./support/select";

// FR-024 and FR-032 (fast launch) with the FR-017 gate, against the stub API.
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

test("fast launch prefills from the last campaign and says where each value came from", async ({ page }) => {
  await page.goto(`${origin}/campaigns/new`);
  await expect(page.getByLabel("Product or collection")).toHaveValue("Embroidered chiffon · Emerald");
  await expect(postedValue(page.getByLabel("Campaign objective"))).toHaveValue("traffic");
  await expect(page.getByText("From your last campaign").first()).toBeVisible();
  await expect(page.getByText("Facebook Feed · single image")).toBeVisible();
});

test("with no history the form still opens with brand values", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await expect(postedValue(page.getByLabel("Campaign objective"))).toHaveValue("");
  await expect(page.getByLabel("On a model")).toBeChecked();
  await expect(page.getByText("From your brand profile")).toBeVisible();
  await expect(page.getByText("From your last campaign")).toHaveCount(0);
});

test("an incomplete brand blocks creation and links to brand setup", async ({ page, request }) => {
  await reset(request, { campaigns: 0, brandComplete: false });
  await page.goto(`${origin}/campaigns/new`);
  await expect(page.getByText("Complete the brand profile before creating a campaign.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Finish brand setup" })).toHaveAttribute("href", "/onboarding");
  await expect(page.getByRole("button", { name: "Create draft" })).toHaveCount(0);
});

test("a double submit creates one campaign", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Festive edit");
  await choose(page.getByLabel("Campaign objective"), "Sales");
  await page.getByLabel("Product or collection").fill("Velvet shawls");
  await page.getByRole("button", { name: "Create draft" }).dblclick();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const stub = await (await request.get(`${stubApi}/__stub/campaigns`)).json();
  expect(stub.count).toBe(1);
});

test("a missing required field is reported under the field", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await page.goto(`${origin}/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Festive edit");
  await choose(page.getByLabel("Campaign objective"), "Sales");
  // Bypass the browser's own check to prove the API's answer is shown.
  await page.getByRole("button", { name: "Create draft" }).evaluate((button) => button.closest("form")!.setAttribute("novalidate", ""));
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue("Festive edit");
});

test("a Viewer opening /campaigns/new sees that only Owners and Editors can create", async ({ page, request }) => {
  await reset(request, { role: "viewer" });
  await page.goto(`${origin}/campaigns/new`);
  await expect(page.getByText("Only an Owner or Editor can create a campaign.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create draft" })).toHaveCount(0);
});
