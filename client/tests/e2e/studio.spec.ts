import { expect, test, type Page } from "@playwright/test";
import { contentState, creativeState, seedAds, seedCreative, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { origin } from "./support/plan-page";

// Photos & ads as in the prototype: one screen for the picture and the texts, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const open = (id: string, query = "") => openReady(page, `${origin}/campaigns/${id}/products${query}`);
const preview = () => page.getByRole("complementary", { name: "Image preview" });

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("pictures are made at an agreed price, with the chosen background, and lead to the texts", async ({ request }) => {
  const id = await seedCreative(request, "fitted");
  await open(id);
  await page.getByRole("button", { name: "Olive" }).click();
  await page.getByRole("button", { name: /Content/ }).click();
  await expect(page.getByText("Generate an image before continuing.")).toBeVisible();
  await preview().getByRole("button", { name: "Generate image" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Generate your images?" })).toBeVisible();
  expect((await contentState(request, id)).sets).toHaveLength(0);
  await dialog.getByLabel("Pictures").selectOption({ label: "3 pictures and 3 texts · 6 credits" });
  await dialog.getByRole("button", { name: "Generate" }).click();
  await expect(preview().getByRole("button", { name: "Continue to content" })).toBeVisible();
  const { sets } = await contentState(request, id);
  expect([sets.length, sets[0].target_visuals]).toEqual([1, 3]);
  expect(sets[0].scene).toContain("Muted olive green backdrop");
  expect((await creativeState(request)).credits).toBe(106);
  await preview().getByRole("button", { name: "Continue to content" }).click();
  await expect(page.getByRole("heading", { name: "Content direction" })).toBeVisible();
});

test("edited words are stored as a new version and sent to review; limits are said at the field", async ({ request }) => {
  const id = await seedAds(request, "ads");
  await open(id, "?edit=content");
  await page.getByLabel("Headline").fill("Emerald, made for you.");
  await page.getByLabel("Ad caption").fill("x".repeat(126));
  await page.getByLabel("Destination link").fill("https://shop.example.com/emerald");
  await page.getByRole("button", { name: "Continue to review" }).click();
  const said = () => page.getByLabel("Ad caption").evaluate((field: HTMLTextAreaElement) => field.validationMessage);
  await expect.poll(said).toContain("Shorten this to 125 characters");
  await page.getByLabel("Ad caption").fill("Soft chiffon for winter evenings.");
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(page).toHaveURL(/\/review$/);
  const ad = page.getByRole("figure", { name: "Facebook ad preview" });
  await expect(ad).toContainText("Emerald, made for you.");
  await expect(ad.getByRole("link", { name: "Learn more" })).toHaveAttribute("href", "https://shop.example.com/emerald");
  expect((await contentState(request, id)).stage).toBe("content_review");
  // Words are free.
  expect((await creativeState(request)).credits).toBe(112);
});

test("drafts written in the browser and the words on the picture stay after a reload", async ({ request }) => {
  const id = await seedAds(request, "ads");
  await open(id);
  await page.getByRole("button", { name: "Top left" }).click();
  await page.getByLabel("Overlay text").fill("The winter edit");
  await page.getByRole("button", { name: /Content/ }).click();
  await page.getByLabel("What makes your product different?").fill("Hand-finished zari");
  await page.getByRole("button", { name: "Regenerate drafts" }).click();
  await page.reload();
  await expect(page.getByLabel("Overlay text")).toHaveValue("The winter edit");
  await page.getByRole("button", { name: /Content/ }).click();
  await expect(page.getByLabel("What makes your product different?")).toHaveValue("Hand-finished zari");
  expect((await creativeState(request)).credits).toBe(112);
});
