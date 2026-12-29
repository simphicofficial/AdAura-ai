import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, dropSession, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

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

const trouble = (request: APIRequestContext, data: { fail?: "list" | "detail" | "plan"; slowMs?: number }) =>
  request.post(`${stubApi}/__stub/campaign-trouble`, { data });
/** A campaign's id by its name; the stub makes new ones on every reset. */
const idOf = async (request: APIRequestContext, name: string) => {
  const { campaigns } = (await (await request.get(`${stubApi}/__stub/campaigns`)).json()) as { campaigns: { id: string; name: string }[] };
  return campaigns.find((c) => c.name === name)!.id;
};
const openDetails = async (page: Page, name: string) => {
  await row(page, name).getByRole("button", { name: `Manage ${name}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Show details" }).click();
  return page.getByRole("dialog", { name: "Campaign details" });
};

const list = (page: Page) => page.getByRole("list", { name: "Campaigns" });
const rows = (page: Page) => list(page).getByRole("listitem");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const metric = (page: Page, name: string) => page.getByRole("group", { name: "Campaign counts" }).getByRole("button", { name: new RegExp(`^${name}`) });

test("the sidebar opens the list, with each campaign's status and next step", async ({ page }) => {
  await openReady(page, `${origin}/desk`);
  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/campaigns`);
  await expect(page.getByRole("heading", { level: 1, name: "Your campaigns." })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  await expect(row(page, "Autumn edit")).toContainText("Needs approval");
  await expect(row(page, "Autumn edit").getByRole("link", { name: "View plan" })).toHaveAttribute("href", /\/campaigns\/[^/]+\/plan$/);
  await expect(row(page, "Everyday elegance")).toContainText("Draft");
  await expect(row(page, "Winter textures").getByRole("link", { name: "Open studio" })).toHaveAttribute("href", /\/products$/);
  await expect(page.getByText("3 of 3 campaigns")).toBeVisible();
});

test("counts, status and search filter the list, survive a reload and can be cleared", async ({ page, request }) => {
  await reset(request, { campaigns: 3, delivered: true });
  await openReady(page, `${origin}/campaigns`);
  await expect(metric(page, "All campaigns")).toContainText("6");
  await expect(metric(page, "Live")).toContainText("1");
  await expect(metric(page, "Needs approval")).toContainText("1");
  await expect(metric(page, "In progress")).toContainText("2");

  await metric(page, "Live").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Summer lawn")).toContainText("Live");
  await page.getByRole("combobox", { name: "Filter by status" }).selectOption("Paused");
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
  await openReady(page, `${origin}/campaigns`);
  const focus = page.getByRole("region", { name: "Pick up where you left off" });
  await expect(focus).toContainText("Autumn edit · Emerald");
  await focus.getByRole("link", { name: "View plan" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[^/]+\/plan$/);
});

test("Manage shows the details, and closing returns to the list", async ({ page }) => {
  await openReady(page, `${origin}/campaigns?status=approval`);
  const details = await openDetails(page, "Autumn edit · Emerald");
  await expect(details.getByText("Traffic")).toBeVisible();
  // The panel names the status as the list does: a waiting plan is not called a draft there.
  await expect(details.getByText("Status", { exact: true }).locator("..")).toHaveText("StatusNeeds approval");
  await expect(details.getByText("$60,000")).toBeVisible();
  await expect(details.getByRole("heading", { name: "Status history" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(page).toHaveURL(/\/campaigns\?status=approval$/);
});

test("a business with no campaigns is asked to create the first one", async ({ page, request }) => {
  await reset(request, { campaigns: 0 });
  await openReady(page, `${origin}/campaigns`);
  await expect(page.getByText("Create your first campaign")).toBeVisible();
  await page.getByRole("link", { name: "Start a brief" }).click();
  await expect(page).toHaveURL(`${origin}/campaigns/new`);
});

test("a Viewer reads the list and cannot create", async ({ page, request }) => {
  await reset(request, { campaigns: 3, role: "viewer" });
  await openReady(page, `${origin}/campaigns`);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole("link", { name: "New campaign" })).toHaveCount(0);
  await openReady(page, `${origin}/campaigns?campaign=${await idOf(request, "Autumn edit · Emerald")}`);
  await expect(page.getByRole("dialog", { name: "Campaign details" }).getByText("Traffic")).toBeVisible();
  await reset(request, { role: "owner" });
});

test("every campaign is counted, past the first page of fifty", async ({ page, request }) => {
  await reset(request, { campaigns: 60 });
  await openReady(page, `${origin}/campaigns`);
  await expect(page.getByText("60 of 60 campaigns")).toBeVisible();
});

test("typing in the middle of a search keeps the cursor where it is", async ({ page }) => {
  await openReady(page, `${origin}/campaigns`);
  const search = page.getByRole("searchbox", { name: "Search campaigns or products" });
  await search.pressSequentially("khddar");
  for (let i = 0; i < 4; i++) await search.press("ArrowLeft");
  await search.pressSequentially("a");
  await expect(search).toHaveValue("khaddar");
  await expect(rows(page)).toHaveCount(1);
});

test("details open at once on a slow connection, and the list stays", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns`);
  await trouble(request, { slowMs: 4000 });
  const details = await openDetails(page, "Autumn edit · Emerald");
  await expect(details.getByRole("status")).toContainText("Loading campaign details", { timeout: 2000 });
  await expect(details.getByText("Traffic")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden({ timeout: 2000 });
  // The menu still works after the panel: nothing is left blocking clicks.
  await expect(await openDetails(page, "Everyday elegance")).toContainText("Lawn suits");
});

test("details that cannot be read say so, and can be tried again", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns`);
  await trouble(request, { fail: "detail" });
  const details = await openDetails(page, "Autumn edit · Emerald");
  await expect(details.getByRole("alert")).toContainText("We couldn't load these details.");
  await expect(details.getByText("not found")).toHaveCount(0);
  await trouble(request, {});
  await details.getByRole("button", { name: "Try again" }).click();
  await expect(details.getByText("Traffic")).toBeVisible();
});

test("a plan that cannot be read is not reported as missing", async ({ page, request }) => {
  await openReady(page, `${origin}/campaigns`);
  await trouble(request, { fail: "plan" });
  const details = await openDetails(page, "Autumn edit · Emerald");
  await expect(details.getByText("Planned budget").locator("..")).toHaveText("Planned budgetCould not load");
});

test("an address naming a campaign that is not there says so", async ({ page }) => {
  await openReady(page, `${origin}/campaigns?campaign=00000000-0000-4000-8000-000000000000`);
  await expect(page.getByRole("dialog", { name: "Campaign details" })).toContainText("Campaign not found");
});

test("a list that cannot be read is reported, not shown as empty", async ({ page, request }) => {
  await trouble(request, { fail: "list" });
  await openReady(page, `${origin}/campaigns`);
  await expect(page.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible();
  await expect(page.getByText("Create your first campaign")).toHaveCount(0);
  await expect(list(page)).toHaveCount(0);
});

test("a slow list shows a loading state", async ({ page, request }) => {
  await openReady(page, `${origin}/occasions`);
  await trouble(request, { slowMs: 3000 });
  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Loading your campaigns" })).toBeVisible({ timeout: 2000 });
  await expect(rows(page)).toHaveCount(3);
});

test("an unknown status in the address shows everything, and the sidebar clears the filters", async ({ page }) => {
  await openReady(page, `${origin}/campaigns?status=bogus`);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole("combobox", { name: "Filter by status" })).toHaveValue("all");

  const search = page.getByRole("searchbox", { name: "Search campaigns or products" });
  await search.fill("khaddar");
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(search).toHaveValue("");
});

test("signed out goes to sign-in, and an unreachable service says so", async ({ page }) => {
  // Cookies are shared across localhost ports; 3108 cannot reach the API.
  await page.goto("http://localhost:3108/campaigns");
  await expect(page.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible();
  await dropSession(page);
  await page.goto(`${origin}/campaigns`);
  await expect(page).toHaveURL(/\/sign-in/);
});

test("each row shows its dates and budget in its saved currency: the brief's own, then the plan's", async ({ page, request }) => {
  const id = await idOf(request, "Everyday elegance");
  await openReady(page, `${origin}/campaigns`);
  await expect(row(page, "Everyday elegance")).toContainText("Not scheduled");
  const { revision } = (await (await request.get(`${stubApi}/v1/campaigns/${id}`)).json()) as { revision: number };
  await request.patch(`${stubApi}/v1/campaigns/${id}`, { data: { expected_revision: revision, starts_on: "2027-02-01", days: 10, budget_minor: 250_000, budget_kind: "daily", currency: "PKR" } });
  await page.reload();
  await expect(row(page, "Everyday elegance")).toContainText("1 Feb – 10 Feb");
  await expect(row(page, "Everyday elegance")).toContainText("PKR 25,000");
  const { campaigns } = (await (await request.get(`${stubApi}/v1/campaigns`)).json()) as { campaigns: { name: string; planned: { source: string } | null }[] };
  expect(campaigns.find((c) => c.name.startsWith("Autumn edit"))!.planned!.source).toBe("plan");
  await expect(row(page, "Autumn edit")).toContainText("–");
});
