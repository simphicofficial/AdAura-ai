import { expect, test, type Page } from "@playwright/test";
import { content, contentState, creative, creativeState, seedAds, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { control, origin } from "./support/plan-page";

// Changes to one picture (FR-059 to FR-066, FR-094) against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const pictures = () => page.getByRole("region", { name: "Pictures" });
const dialog = () => page.getByRole("dialog");
const shown = (number: number) => page.getByRole("img", { name: `Picture 1, version ${number}` });
const open = (id: string) => openReady(page, `${origin}/campaigns/${id}/studio`);

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("a picture is edited with words while the old version stays", async ({ request }) => {
  await open(await seedAds(request, "selected"));
  await control(request, "job", { hold: true });
  await pictures().getByRole("button", { name: "Edit with words" }).click();
  await dialog().getByLabel("What should change?").fill("See https://example.com");
  await dialog().getByRole("button", { name: "Edit for 2 credits" }).click();
  await expect(dialog().getByRole("alert")).toContainText("without links");
  await dialog().getByLabel("What should change?").fill("Make the background softer");
  await dialog().getByRole("button", { name: "Edit for 2 credits" }).click();
  await expect(dialog()).toBeHidden();
  await expect(page.getByText("Making the new version")).toBeVisible();
  await expect(shown(1)).toBeVisible();
  await expect(pictures().getByRole("button", { name: "Crop" })).toHaveCount(0);
  await control(request, "job", { hold: false, finish: true });
  await expect(shown(2)).toBeVisible();
  expect((await creativeState(request)).credits).toBe(110);
});

test("crop and added text are free, and a new picture says it drops them", async ({ request }) => {
  await open(await seedAds(request, "selected"));
  await pictures().getByRole("button", { name: "Crop" }).click();
  await dialog().getByRole("radio", { name: "Square" }).check();
  await dialog().getByRole("radio", { name: "Top" }).check();
  await dialog().getByRole("button", { name: "Crop" }).click();
  await expect(shown(2)).toBeVisible();
  await pictures().getByRole("button", { name: "Add text" }).click();
  await dialog().getByLabel("Discount in percent").fill("20");
  await dialog().getByRole("button", { name: "Add text" }).click();
  await expect(shown(3)).toBeVisible();
  await pictures().getByRole("button", { name: "Add text" }).click();
  await expect(dialog().getByText("This replaces “20% OFF”.")).toBeVisible();
  await dialog().getByRole("button", { name: "Cancel" }).click();
  expect((await creativeState(request)).credits).toBe(112);
  await pictures().getByRole("button", { name: "Try again" }).click();
  await expect(dialog().getByText("will not keep the added text or the crop")).toBeVisible();
  await dialog().getByRole("button", { name: "Make it for 2 credits" }).click();
  await expect(shown(4)).toBeVisible();
});

test("an earlier version is restored as a new one", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await content(request, { touch: true, campaignId: id });
  await open(id);
  await expect(shown(2)).toBeVisible();
  await pictures().getByRole("button", { name: "History of Picture 1" }).click();
  await expect(dialog().getByRole("listitem")).toHaveCount(2);
  await expect(dialog().getByRole("listitem").first().getByText("In use")).toBeVisible();
  await dialog().getByRole("button", { name: "Restore version 1" }).click();
  await expect(shown(3)).toBeVisible();
  expect((await contentState(request, id)).versions[0]).toBe(3);
});

test("a change that fails keeps the picture and costs nothing", async ({ request }) => {
  await open(await seedAds(request, "selected"));
  await creative(request, { failNext: "edit" });
  await pictures().getByRole("button", { name: "Edit with words" }).click();
  await dialog().getByLabel("What should change?").fill("Make it a little brighter");
  await dialog().getByRole("button", { name: "Edit for 2 credits" }).click();
  await expect(page.getByText("The edit made no visible change.")).toBeVisible();
  await expect(shown(1)).toBeVisible();
  expect((await creativeState(request)).credits).toBe(112);
});

test("editing an approved picture warns, then withdraws the approval", async ({ request }) => {
  const id = await seedAds(request, "approved");
  await open(id);
  await pictures().getByRole("button", { name: "Crop" }).click();
  await expect(dialog().getByText("A new version withdraws the approval.")).toBeVisible();
  await dialog().getByRole("button", { name: "Crop" }).click();
  await expect(shown(2)).toBeVisible();
  expect((await contentState(request, id)).stage).toBe("content_review");
  await expect(page.getByRole("complementary", { name: "Next step" }).getByText("Approved")).toHaveCount(0);
});

test("a teammate's newer version is shown, not replaced", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await pictures().getByRole("button", { name: "Crop" }).click();
  await content(request, { touch: true, campaignId: id });
  await dialog().getByRole("button", { name: "Crop" }).click();
  await expect(dialog().getByRole("alert")).toContainText("The latest is shown now.");
  await dialog().getByRole("button", { name: "Cancel" }).click();
  await expect(shown(2)).toBeVisible();
  expect((await contentState(request, id)).versions[0]).toBe(2);
});

test("a Viewer can read the history but not restore", async ({ request }) => {
  const id = await seedAds(request, "selected", { role: "viewer" });
  await content(request, { touch: true, campaignId: id });
  await open(id);
  await pictures().getByRole("button", { name: "History of Picture 1" }).click();
  await expect(dialog().getByRole("listitem")).toHaveCount(2);
  await expect(dialog().getByRole("button", { name: /Restore/ })).toHaveCount(0);
});
