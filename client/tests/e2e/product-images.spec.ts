import { expect, test, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-040 against the stub API on port 3109: the file goes from the browser straight to storage,
// is checked in the background, and the chosen list is saved to the campaign.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";
// One real pixel, so the browser can show it. The stub rejects a file that contains "damaged".
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const photo = (name: string, buffer = pixel) => ({ name, mimeType: "image/png", buffer });
let url = "";

const panel = (page: Page) => page.getByRole("region", { name: "Product images" });
const picker = (page: Page) => page.getByLabel("Choose product images");
// setInputFiles does not wait for an enabled field by itself.
const choose = async (page: Page, ...files: ReturnType<typeof photo>[]) => {
  await expect(picker(page)).toBeEnabled();
  await picker(page).setInputFiles(files);
};
const next = (page: Page) => page.getByRole("button", { name: "Save images and continue" });

async function reset(request: import("@playwright/test").APIRequestContext, role = "owner") {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3, role } });
  const stub = await (await request.get(`${stubApi}/__stub/campaigns`)).json();
  const id = stub.campaigns.find((c: { name: string }) => c.name === "Winter textures").id;
  url = `${origin}/campaigns/${id}/products`;
}

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await reset(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
  await openReady(page, url);
});

test("photos can be chosen only once the page can take them", async ({ page }) => {
  // A slow connection: the page is visible before its code has arrived.
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });
  await page.goto(url, { waitUntil: "commit" });
  await expect(page.getByRole("button", { name: "Add photos" })).toBeDisabled();
  await choose(page, photo("front.png"));
  await expect(panel(page).getByRole("listitem")).toHaveCount(1);
});

test("uploads, checks and saves images that are still there after a reload", async ({ page }) => {
  await expect(page.getByRole("complementary", { name: "Design preview" })).toHaveCount(0);
  await expect(next(page)).toBeDisabled();
  await choose(page, photo("front.png"), photo("back.png"));
  await expect(panel(page).getByText("Checking")).toHaveCount(2);
  await expect(next(page)).toBeDisabled();
  await expect(panel(page).getByText("Checking")).toHaveCount(0);
  await panel(page).getByRole("listitem").filter({ hasText: "back.png" }).getByText("Make main").click();
  await expect(panel(page).getByRole("radio", { name: "Make back.png the main image" })).toBeChecked();
  await next(page).click();
  await expect(page).toHaveURL(/\/model$/);

  await page.goto(url);
  await expect(panel(page).getByText("2 of 5 photos")).toBeVisible();
  await expect(panel(page).getByRole("radio").nth(1)).toBeChecked();
  // The picture itself loads from the short-lived view link.
  await expect.poll(() => panel(page).getByRole("img").first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
});

test("a damaged image shows the reason and is never saved", async ({ page }) => {
  await choose(page, photo("good.png"), photo("bad.png", Buffer.from("damaged")));
  await expect(panel(page).getByText("The image file is damaged and could not be read.")).toBeVisible();
  await next(page).click();
  await expect(page).toHaveURL(/\/model$/);
  await page.goto(url);
  await expect(panel(page).getByText("1 of 5 photos")).toBeVisible();
});

test("a broken connection offers another try", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/fail-next-upload`);
  await choose(page, photo("front.png"));
  await expect(panel(page).getByText("The upload did not finish.")).toBeVisible();
  await expect(next(page)).toBeDisabled();
  await panel(page).getByRole("button", { name: "Try front.png again" }).click();
  await expect(next(page)).toBeEnabled();
});

test("the wrong type and a sixth image are refused before any upload", async ({ page }) => {
  await choose(page, { name: "notes.gif", mimeType: "image/gif", buffer: pixel });
  await expect(panel(page).getByRole("alert")).toContainText("Use a JPG or PNG image.");
  await choose(page, ...[1, 2, 3, 4, 5, 6].map((n) => photo(`${n}.png`)));
  await expect(panel(page).getByRole("alert")).toContainText("up to 5 images");
  await expect(panel(page).getByRole("listitem")).toHaveCount(5);
});

test("a change made elsewhere is reported, not overwritten", async ({ page, context }) => {
  test.slow(); // Two tabs, each with its own upload and check.
  await choose(page, photo("front.png"));
  await expect(next(page)).toBeEnabled();
  const other = await context.newPage();
  await other.goto(url);
  await choose(other, photo("other.png"));
  await next(other).click();
  await expect(other).toHaveURL(/\/model$/);
  await next(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "The images changed since you loaded them." })).toBeInViewport();
});

test("photos stay closed until the plan is approved", async ({ page, request }) => {
  const stub = await (await request.get(`${stubApi}/__stub/campaigns`)).json();
  const waiting = stub.campaigns.find((c: { name: string }) => c.name === "Autumn edit · Emerald").id;
  await page.goto(`${origin}/campaigns/${waiting}/products`);
  await expect(page.getByRole("heading", { name: "Approve your plan first." })).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
  await page.getByRole("link", { name: "Go to the plan" }).click();
  await expect(page).toHaveURL(/\/plan$/);
});

test("a Viewer sees the images without upload controls", async ({ page, request }) => {
  await reset(request, "viewer");
  await page.goto(url);
  await expect(panel(page).getByText("No product images yet.")).toBeVisible();
  await expect(page.getByLabel("Choose product images")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Continue" })).toBeVisible();
});
