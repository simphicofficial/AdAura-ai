import { readFileSync } from "node:fs";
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

const panel = (page: Page) => page.getByRole("region", { name: "Product photos", exact: true });
const picker = (page: Page) => page.getByLabel("Choose product photos");
const choose = (page: Page, ...files: ReturnType<typeof photo>[]) => picker(page).setInputFiles(files);
const photos = (page: Page) => panel(page).getByRole("button", { name: /main photo/i });
/** Saves the photos, then opens the step that is still missing. */
const next = (page: Page) => page.getByRole("button", { name: "Generate image" });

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

test("uploads, checks and saves photos that are still there after a reload", async ({ page }) => {
  await choose(page, photo("front.png"), photo("back.png"));
  await expect(panel(page).getByText("Checking")).toHaveCount(2);
  await next(page).click();
  await expect(page.getByText("Your photos are still being checked.")).toBeVisible();
  await expect(panel(page).getByText("Checking")).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Make back.png the main photo" }).click();
  await expect(panel(page).getByRole("button", { name: "Main photo, back.png" })).toHaveAttribute("aria-pressed", "true");
  // The plan shows the product on a model, so the model comes before the pictures.
  await next(page).click();
  await expect(page).toHaveURL(/\/model$/);

  await openReady(page, url);
  await expect(panel(page).getByText("2 of 5 photos")).toBeVisible();
  await expect(photos(page).nth(1)).toHaveAttribute("aria-pressed", "true");
  // The picture itself loads from the short-lived view link.
  await expect.poll(() => panel(page).locator("img").first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
});

test("a WebP photo is turned into a PNG before it is sent", async ({ page }) => {
  await choose(page, { name: "suit.webp", mimeType: "image/webp", buffer: readFileSync("public/sample/model.webp") });
  await expect(photos(page)).toHaveCount(1);
  await expect(panel(page).getByText(/^(Uploading|Checking)$/)).toHaveCount(0);
  await expect(panel(page).getByText("The upload did not finish.")).toHaveCount(0);
});

test("a damaged photo shows the reason and is never saved", async ({ page }) => {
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
  await next(page).click();
  await expect(page.getByText("Try the failed upload again, or remove it.")).toBeVisible();
  await panel(page).getByRole("button", { name: "Try again" }).click();
  await expect(panel(page).getByText("The upload did not finish.")).toHaveCount(0);
});

test("the wrong type and a sixth photo are refused before any upload", async ({ page }) => {
  await choose(page, { name: "notes.gif", mimeType: "image/gif", buffer: pixel });
  await expect(panel(page).getByRole("alert")).toContainText("Use a JPG, PNG or WebP image.");
  await choose(page, ...[1, 2, 3, 4, 5, 6].map((n) => photo(`${n}.png`)));
  await expect(panel(page).getByRole("alert")).toContainText("up to 5 images");
  await expect(photos(page)).toHaveCount(5);
});

test("a change made elsewhere is reported, not overwritten", async ({ page, context }) => {
  test.slow(); // Two tabs, each with its own upload and check.
  await choose(page, photo("front.png"));
  await expect(photos(page)).toHaveCount(1);
  const other = await context.newPage();
  await openReady(other, url);
  await choose(other, photo("other.png"));
  await expect(photos(other)).toHaveCount(1);
  for (const tab of [page, other]) await expect(panel(tab).getByText(/^(Uploading|Checking)$/)).toHaveCount(0);
  await next(other).click();
  await expect(other).toHaveURL(/\/model$/);
  await next(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "The images changed since you loaded them." })).toBeVisible();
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
  await expect(panel(page).getByText("0 of 5 photos")).toBeVisible();
  await expect(page.getByLabel("Choose product photos")).toHaveCount(0);
  await expect(next(page)).toHaveCount(0);
});
