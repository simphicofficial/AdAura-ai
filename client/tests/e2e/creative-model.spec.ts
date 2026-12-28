import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { creative, creativeState, seedCreative, sentKeys, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { campaignId, control, origin } from "./support/plan-page";

// The model step (FR-042) against the stub API: choose, create and upload a model, and ask for a fitting.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const card = (name: string) => page.getByRole("region", { name: "Choose a model" }).getByRole("listitem").filter({ hasText: name });
const next = () => page.getByRole("complementary", { name: "Next step" });
const open = (id: string) => openReady(page, `${origin}/campaigns/${id}/model`);

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("a model is chosen and stays chosen, and the fitting can then be asked for", async ({ request }) => {
  await open(await seedCreative(request, "model"));
  await expect(next().getByRole("button", { name: "Create fitting for 4 credits" })).toBeDisabled();
  await page.getByRole("button", { name: "Choose Areeba" }).click();
  await expect(card("Areeba").getByText("Chosen")).toBeVisible();
  await page.reload();
  await expect(card("Areeba").getByText("Chosen")).toBeVisible();
  await expect(next().getByRole("heading", { name: "Dress Areeba in your product" })).toBeVisible();
  await next().getByRole("button", { name: "Create fitting for 4 credits" }).click();
  await expect(page).toHaveURL(/\/fitting$/);
  expect((await creativeState(request)).fittings).toHaveLength(1);
});

test("a created model shows its progress, then can be chosen, and is charged once", async ({ request }) => {
  await open(await seedCreative(request, "photos"));
  await control(request, "job", { hold: true });
  await expect(page.getByText("No models yet")).toBeVisible();
  await page.getByRole("button", { name: "Create a model" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Mahnoor");
  await dialog.getByLabel("Mood and light").fill("Calm expression, soft studio light");
  await dialog.getByRole("button", { name: "Create for 4 credits" }).click();
  await expect(dialog).toBeHidden();
  await expect(card("Mahnoor").getByText("In progress")).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose Mahnoor" })).toHaveCount(0);
  await control(request, "job", { hold: false, finish: true });
  await page.getByRole("button", { name: "Choose Mahnoor" }).click();
  await expect(card("Mahnoor").getByText("Chosen")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(108);
});

test("a model that could not be made says why, costs nothing and can be removed", async ({ request }) => {
  await open(await seedCreative(request, "photos"));
  await creative(request, { failNext: "model" });
  await page.getByRole("button", { name: "Create a model" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Sana");
  await page.getByRole("dialog").getByLabel("Mood and light").fill("Soft light");
  await page.getByRole("dialog").getByRole("button", { name: "Create for 4 credits" }).click();
  await expect(card("Sana").getByText("The image model declined this request.")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(112);
  await page.getByRole("button", { name: "Remove Sana" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove model" }).click();
  await expect(page.getByText("No models yet")).toBeVisible();
});

test("an uploaded photo needs its check and the consent statement", async ({ request }) => {
  await open(await seedCreative(request, "photos"));
  await page.getByRole("button", { name: "Upload a photo" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Photo", { exact: true }).setInputFiles({ name: "sana.png", mimeType: "image/png", buffer: readFileSync("public/sample/model.webp") });
  await dialog.getByLabel("Name").fill("Sana");
  await expect(dialog.getByText("Ready to use")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add model" })).toBeDisabled();
  await dialog.getByLabel(/I confirm that I have the right to use this photo/).check();
  await dialog.getByRole("button", { name: "Add model" }).click();
  await expect(card("Sana").getByText("Your photo")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(112);
});

test("another model warns before it sets the accepted fitting aside", async ({ request }) => {
  await open(await seedCreative(request, "fitted"));
  await expect(next().getByRole("link", { name: "Continue to ads" })).toBeVisible();
  await page.getByRole("button", { name: "Choose Studio model 2" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("You will need a new fitting.")).toBeVisible();
  await dialog.getByRole("button", { name: "Use Studio model 2" }).click();
  await expect(next().getByRole("button", { name: "Create fitting for 4 credits" })).toBeEnabled();
  expect((await creativeState(request)).fittings).toEqual(["rejected", "superseded"]);
});

test("a teammate's change, a new price and missing credits are explained", async ({ request }) => {
  const id = await seedCreative(request, "model");
  await open(id);
  await creative(request, { touch: true, campaignId: id });
  await page.getByRole("button", { name: "Choose Areeba" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "This changed since you opened it." })).toBeVisible();
  await page.getByRole("button", { name: "Choose Areeba" }).click();
  await expect(card("Areeba").getByText("Chosen")).toBeVisible();
  await creative(request, { rateVersion: 2 });
  await next().getByRole("button", { name: /Create fitting/ }).click();
  await expect(next().getByRole("alert")).toContainText("The price changed.");
  await creative(request, { credits: 3 });
  await page.reload();
  await expect(next().getByRole("button", { name: /Create fitting/ })).toBeDisabled();
  await expect(next().getByText("You have 3 credits.")).toBeVisible();
  expect((await creativeState(request)).fittings).toEqual([]);
});

test("a repeat after a lost answer carries the same key and is charged once", async ({ request }) => {
  await open(await seedCreative(request, "photos"));
  await creative(request, { lose: true });
  await page.getByRole("button", { name: "Create a model" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Mahnoor");
  await dialog.getByLabel("Mood and light").fill("Soft light");
  await dialog.getByRole("button", { name: "Create for 4 credits" }).click();
  await expect(dialog.getByRole("alert")).toContainText("AdAura could not be reached.");
  await dialog.getByRole("button", { name: "Create for 4 credits" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Choose Mahnoor" })).toBeVisible();
  const state = await creativeState(request);
  expect([state.models, state.credits]).toEqual([1, 108]);
  const keys = await sentKeys(request);
  expect(keys).toHaveLength(2);
  expect(new Set(keys).size).toBe(1);
});

test("a product-only campaign skips the step, and an unapproved plan closes it", async ({ request }) => {
  const id = await seedCreative(request);
  const waiting = await campaignId(request);
  await page.goto(`${origin}/campaigns/${waiting}/model`);
  await expect(page.getByRole("heading", { name: "Approve your plan first." })).toBeVisible();
  await creative(request, { productOnly: true, campaignId: id });
  await page.goto(`${origin}/campaigns/${id}/model`);
  await expect(page.getByRole("heading", { name: "No model step for this campaign" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Photo steps" })).toHaveCount(0);
});

test("a Viewer sees the models and changes nothing", async ({ request }) => {
  await open(await seedCreative(request, "fitting", { role: "viewer" }));
  await expect(card("Areeba").getByText("Chosen")).toBeVisible();
  for (const name of ["Create a model", "Upload a photo", "Choose Studio model 2", "Remove Areeba"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
});
