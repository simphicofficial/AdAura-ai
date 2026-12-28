import { expect, test, type Page } from "@playwright/test";
import { content, contentState, creative, creativeState, seedAds, seedCreative, sentKeys, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { campaignId, control, origin } from "./support/plan-page";

// Content review and G2 (FR-066 to FR-077) against the stub API: only a person's decision on exactly what is shown approves an ad.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const rail = () => page.getByRole("complementary", { name: "Next step" });
const approve = () => rail().getByRole("button", { name: "Approve ad" });
const checkbox = () => rail().getByLabel("I've checked the picture and the text.");
const open = (id: string, query = "") => openReady(page, `${origin}/campaigns/${id}/review${query}`);

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("the shown ad is approved after the check, and nothing is published or spent", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await expect(page.getByRole("figure", { name: "Facebook Feed preview" })).toContainText("Har lamha, kuch khaas.");
  await expect(page.getByText("To check: Check this claim")).toBeVisible();
  await expect(page.getByText("Matches your brand")).toBeVisible();
  await expect(page.getByText("9 out of 10").first()).toBeVisible();
  await expect(approve()).toBeDisabled();
  await checkbox().check();
  await approve().click();
  await expect(rail().getByRole("heading", { name: "This ad is approved" })).toBeVisible();
  const state = await contentState(request, id);
  expect([state.stage, state.selection.decisions.length, state.selection.decisions[0].gate]).toEqual(["content_approved", 1, "g2"]);
  expect((await creativeState(request)).credits).toBe(112);
  await expect(rail().getByRole("link", { name: "Set up publishing" })).toHaveAttribute("href", `/campaigns/${id}/publish`);
});

test("nothing in the address approves an ad", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id, "?state=approved&decision=approved&gate=g2");
  await expect(rail().getByRole("heading", { name: "Approve this ad?" })).toBeVisible();
  await expect(approve()).toBeDisabled();
  expect((await contentState(request, id)).stage).toBe("content_review");
});

test("a change made elsewhere is shown, and takes the check with it", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await checkbox().check();
  await content(request, { touch: true, campaignId: id });
  await approve().click();
  await expect(rail().getByRole("alert")).toContainText("The latest is shown now.");
  await expect(checkbox()).not.toBeChecked();
  await expect(approve()).toBeDisabled();
  await expect(page.getByText("1, version 2")).toBeVisible();
  expect((await contentState(request, id)).selection.decisions).toHaveLength(0);
});

test("an approval withdrawn by a change has to be given again", async ({ request }) => {
  const id = await seedAds(request, "approved");
  await content(request, { touch: true, campaignId: id });
  await open(id);
  await expect(rail().getByText("The ad changed after it was approved")).toBeVisible();
  await checkbox().check();
  await approve().click();
  await expect(rail().getByRole("heading", { name: "This ad is approved" })).toBeVisible();
});

test("changes are asked for with a reason, and the ad stays unapproved", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await rail().getByRole("button", { name: "Ask for changes" }).click();
  await rail().getByLabel("What should change?").fill("Show more of the dupatta.");
  await rail().getByRole("button", { name: "Ask for changes" }).click();
  await expect(rail().getByRole("heading", { name: "Changes were asked for" })).toBeVisible();
  await expect(rail().getByText("“Show more of the dupatta.”").first()).toBeVisible();
  await expect(rail().getByRole("link", { name: "Change the ad" })).toHaveAttribute("href", `/campaigns/${id}/studio`);
  expect((await contentState(request, id)).stage).toBe("content_review");
});

test("advice followed here waits for the new version and its review", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await control(request, "job", { hold: true });
  await page.getByRole("button", { name: "Apply for 2 credits" }).click();
  await expect(rail().getByText("A new version of the picture is being made.")).toBeVisible();
  await expect(checkbox()).toBeDisabled();
  await control(request, "job", { hold: false, finish: true });
  await expect(page.getByText("1, version 2")).toBeVisible();
  await expect(checkbox()).toBeEnabled();
});

test("a review that failed stops the approval", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await creative(request, { failNext: "review" });
  await content(request, { touch: true, campaignId: id });
  await open(id);
  await expect(rail().getByText("The review of the picture did not finish.")).toBeVisible();
  await expect(checkbox()).toBeDisabled();
});

test("a repeat after a lost answer is one approval", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await open(id);
  await checkbox().check();
  await creative(request, { lose: true });
  await approve().click();
  await expect(rail().getByRole("heading", { name: "This ad is approved" })).toBeVisible();
  expect((await contentState(request, id)).selection.decisions).toHaveLength(1);
  expect(new Set(await sentKeys(request)).size).toBe(1);
});

test("without a choice or a plan the step says what comes first, and a Viewer cannot decide", async ({ request }) => {
  await page.goto(`${origin}/campaigns/${await seedAds(request, "ads")}/review`);
  await expect(page.getByRole("heading", { name: "Choose your ad first." })).toBeVisible();
  await page.goto(`${origin}/campaigns/${await seedCreative(request, "fitted")}/review`);
  await expect(page.getByRole("heading", { name: "There is no ad yet." })).toBeVisible();
  await page.goto(`${origin}/campaigns/${await campaignId(request)}/review`);
  await expect(page.getByRole("heading", { name: "Approve your plan first." })).toBeVisible();
  await open(await seedAds(request, "selected", { role: "viewer" }));
  await expect(rail().getByText("An Owner or Editor decides.")).toBeVisible();
  await expect(rail().getByRole("button")).toHaveCount(0);
});
