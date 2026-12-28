import { expect, test, type Page } from "@playwright/test";
import { content, contentState, creative, creativeState, seedAds, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { origin } from "./support/plan-page";
import { choose } from "./support/select";

// The ad texts (FR-054 to FR-058, FR-062, FR-065) against the stub API. A text never touches the pictures.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const text = () => page.getByRole("region", { name: "Ad text" });
const dialog = () => page.getByRole("dialog");
const open = (id: string) => openReady(page, `${origin}/campaigns/${id}/studio`);

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("a text is edited by hand for free, and the pictures stay as they are", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await text().getByRole("button", { name: "Edit text" }).click();
  await text().getByLabel("Headline").fill("Emerald, made to be noticed.");
  await expect(text().getByText("28 of 40 characters")).toBeVisible();
  await text().getByRole("button", { name: "Save text" }).click();
  await expect(text().getByText("Emerald, made to be noticed.")).toBeVisible();
  await expect(page.getByRole("figure", { name: "Facebook Feed preview" })).toContainText("Emerald, made to be noticed.");
  await page.reload();
  await expect(text().getByText("Emerald, made to be noticed.")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(112);
  expect((await contentState(request, id)).versions).toEqual([1, 1, 1, 2, 1, 1]);
});

test("text that does not fit is marked field by field, and nothing is lost", async ({ request }) => {
  await open(await seedAds(request, "selected"));
  await text().getByRole("button", { name: "Edit text" }).click();
  await text().getByRole("button", { name: "Save text" }).click();
  await expect(text().getByRole("alert")).toContainText("Nothing is different yet.");
  const long = "A headline that is far too long for Facebook Feed";
  await text().getByLabel("Headline").fill(long);
  await text().getByLabel("Main text").fill("Visit www.example.com");
  await text().getByLabel(/Hashtags/).fill("NoHash");
  await text().getByRole("button", { name: "Save text" }).click();
  await expect(text().getByText("This is longer than Facebook Feed shows.")).toBeVisible();
  await expect(text().getByText("Links are not allowed here.")).toBeVisible();
  await expect(text().getByText(/Start each hashtag with #/)).toBeVisible();
  // Another text can be read without losing these words.
  await page.getByRole("tab", { name: "Text 2" }).click();
  await expect(text().getByText("Rang jo yaad rahe.")).toBeVisible();
  await page.getByRole("tab", { name: "Text 1" }).click();
  await expect(text().getByLabel("Headline")).toHaveValue(long);
});

test("a rewrite in another tone costs its price and touches no picture", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await text().getByRole("button", { name: "Rewrite for 1 credit" }).click();
  await choose(dialog().getByLabel("Tone"), "Bold");
  await dialog().getByRole("button", { name: "Rewrite for 1 credit" }).click();
  await expect(text().getByText("Nayi shaam, naya andaaz.")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(111);
  expect((await contentState(request, id)).versions).toEqual([1, 1, 1, 2, 1, 1]);
  await text().getByRole("button", { name: "History of Text 1" }).click();
  await dialog().getByRole("button", { name: "Restore version 1" }).click();
  await expect(text().getByText("Har lamha, kuch khaas.")).toBeVisible();
});

test("Urdu is shown and edited from right to left, in its own script", async ({ request }) => {
  await open(await seedAds(request, "selected", { language: "urdu" }));
  await expect(text().getByText("Urdu, elegant and warm")).toBeVisible();
  await expect(text().locator('[lang="ur"][dir="rtl"]').filter({ hasText: "ہر لمحہ، کچھ خاص" })).toBeVisible();
  await expect(page.getByRole("figure", { name: "Facebook Feed preview" }).locator('[dir="rtl"]').first()).toBeVisible();
  await text().getByRole("button", { name: "Edit text" }).click();
  await expect(text().getByLabel("Headline")).toHaveAttribute("dir", "rtl");
  for (const label of ["Headline", "Main text", "Description"]) await text().getByLabel(label).fill("Nayi shaam");
  await text().getByRole("button", { name: "Save text" }).click();
  await expect(text().getByRole("alert")).toContainText("Write this text in Urdu script.");
  await text().getByLabel("Headline").fill("نئی شام");
  await text().getByLabel("Main text").fill("زمرد شفون جو ہر نظر کو روک لے۔");
  await text().getByLabel("Description").fill("نئی کلیکشن");
  await text().getByRole("button", { name: "Save text" }).click();
  await expect(text().getByText("نئی شام")).toBeVisible();
});

test("only the buttons this campaign may use are offered", async ({ request }) => {
  await open(await seedAds(request, "selected"));
  await text().getByRole("button", { name: "Edit text" }).click();
  await text().getByLabel("Button").click();
  await expect(page.getByRole("option")).toHaveText(["Learn more"]);
  await page.keyboard.press("Escape");
});

test("a teammate's newer text is shown before it can be replaced", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await text().getByRole("button", { name: "Edit text" }).click();
  await text().getByLabel("Headline").fill("My own headline");
  await content(request, { touchText: true, campaignId: id });
  await text().getByRole("button", { name: "Save text" }).click();
  await expect(text().getByText("The text now in use.")).toBeVisible();
  await expect(text().getByText("Nayi shaam, naya andaaz.")).toBeVisible();
  await expect(text().getByLabel("Headline")).toHaveValue("My own headline");
  expect((await contentState(request, id)).versions[3]).toBe(2);
});

test("editing an approved text warns, then withdraws the approval; a Viewer only reads", async ({ request }) => {
  const id = await seedAds(request, "approved");
  await open(id);
  await text().getByRole("button", { name: "Edit text" }).click();
  await expect(text().getByText("A new version withdraws the approval.")).toBeVisible();
  await text().getByLabel("Description").fill("Nayi collection");
  await text().getByRole("button", { name: "Save text" }).click();
  await expect(text().getByText("Nayi collection", { exact: true })).toBeVisible();
  expect((await contentState(request, id)).stage).toBe("content_review");
  await creative(request, { credits: 0 });
  await page.reload();
  await text().getByRole("button", { name: "Rewrite for 1 credit" }).click();
  await expect(dialog().getByRole("button", { name: "Rewrite for 1 credit" })).toBeDisabled();
  await open(await seedAds(request, "selected", { role: "viewer" }));
  for (const name of ["Edit text", /^Rewrite/]) await expect(text().getByRole("button", { name })).toHaveCount(0);
});
