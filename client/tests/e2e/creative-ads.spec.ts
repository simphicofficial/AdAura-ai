import { expect, test, type Page } from "@playwright/test";
import { content, contentState, creative, creativeState, seedAds, seedCreative, sentKeys, signInAsOwner } from "./support/creative-page";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { control, origin } from "./support/plan-page";

// The ads step (FR-041 to FR-053, FR-073 to FR-076) against the stub API: make a set, follow it, and choose the ad.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let page: Page;
const next = () => page.getByRole("complementary", { name: "Next step" });
const pictures = () => page.getByRole("region", { name: "Pictures" });
const open = (id: string) => openReady(page, `${origin}/campaigns/${id}/studio`);

test.beforeAll(async ({ browser, request }) => {
  page = await (await browser.newContext()).newPage();
  await signInAsOwner(page, request);
});
test.afterAll(() => page.close());

test("a set is made at the price shown, with progress, and paid per picture", async ({ request }) => {
  const id = await seedCreative(request, "fitted");
  await open(id);
  await control(request, "job", { hold: true });
  await page.getByRole("radio", { name: /5 pictures/ }).check();
  await expect(page.getByRole("button", { name: "Make ads for 10 credits" })).toBeVisible();
  await page.getByRole("radio", { name: /3 pictures/ }).check();
  await page.getByRole("button", { name: "Elegant" }).click();
  await page.getByRole("button", { name: "Warm" }).click();
  await expect(page.getByRole("button", { name: "Bold" })).toBeDisabled();
  await page.getByLabel(/Background for lifestyle/).fill("A sunlit courtyard");
  await page.getByRole("button", { name: "Make ads for 6 credits" }).click();
  await expect(page.getByText("0 of 3 pictures ready")).toBeVisible();
  await expect(page.getByRole("button", { name: "Make more ads" })).toHaveCount(0);
  await control(request, "job", { hold: false, finish: true });
  await expect(page.getByRole("img", { name: "Picture 1, version 1" })).toBeVisible();
  await expect(page.getByText("The garment is sharp")).toBeVisible();
  const { sets } = await contentState(request, id);
  expect(sets).toHaveLength(1);
  expect([sets[0].target_visuals, sets[0].tones, sets[0].scene]).toEqual([3, ["elegant", "warm"], "A sunlit courtyard"]);
  expect((await creativeState(request)).credits).toBe(106);
});

test("what could not be made is said, not charged, and made again on its own", async ({ request }) => {
  const id = await seedCreative(request, "fitted");
  await open(id);
  await creative(request, { failNext: "picture" });
  await page.getByRole("button", { name: "Make ads for 8 credits" }).click();
  await expect(page.getByText("AdAura could not make 1 picture.")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(106);
  await pictures().getByRole("button", { name: /Picture 4.*not made/ }).click();
  await expect(page.getByText("The result was too close to another image.")).toBeVisible();
  await page.getByRole("button", { name: "Try the missing parts again for 2 credits" }).click();
  await expect(page.getByText("AdAura could not make 1 picture.")).toHaveCount(0);
  await expect(pictures().getByRole("button", { name: /^Picture 4/ })).toHaveAccessibleName(/^Picture 4, lifestyle$/);
  expect((await creativeState(request)).credits).toBe(104);
});

test("a set that delivers nothing costs nothing and can be asked for again", async ({ request }) => {
  await open(await seedCreative(request, "fitted"));
  await creative(request, { failNext: "set" });
  await page.getByRole("button", { name: "Make ads for 8 credits" }).click();
  await expect(page.getByText("The image model declined this request.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Make ads for 8 credits" })).toBeEnabled();
  expect((await creativeState(request)).credits).toBe(112);
});

test("a picture and a text are chosen together and stay chosen", async ({ request }) => {
  const id = await seedAds(request, "ads");
  await open(id);
  await pictures().getByRole("button", { name: /^Picture 2/ }).click();
  await page.getByRole("tab", { name: "Text 3" }).click();
  await expect(page.getByRole("figure", { name: "Facebook Feed preview" })).toContainText("Saadgi mein shaan.");
  await next().getByRole("button", { name: "Use Picture 2 with Text 3" }).click();
  await expect(next().getByText("Picture 2 with Text 3 is your ad.")).toBeVisible();
  await page.reload();
  await expect(next().getByText("Picture 2 with Text 3 is your ad.")).toBeVisible();
  await expect(pictures().getByRole("button", { name: /Picture 2.*chosen/ })).toHaveAttribute("aria-pressed", "true");
  await expect(next().getByRole("link", { name: "Continue to review" })).toHaveAttribute("href", `/campaigns/${id}/review`);
});

test("another choice after the approval asks first, then withdraws it", async ({ request }) => {
  const id = await seedAds(request, "approved");
  await open(id);
  await expect(next().getByText("Picture 1 with Text 1 is approved.")).toBeVisible();
  await page.getByRole("tab", { name: "Text 2" }).click();
  await next().getByRole("button", { name: "Use Picture 1 with Text 2" }).click();
  expect((await contentState(request, id)).stage).toBe("content_approved");
  await page.getByRole("dialog").getByRole("button", { name: "Change the ad" }).click();
  await expect(next().getByText("Picture 1 with Text 2 is your ad.")).toBeVisible();
  expect((await contentState(request, id)).stage).toBe("content_review");
});

test("advice is applied for its price, or declined for free", async ({ request }) => {
  const id = await seedAds(request, "ads");
  await open(id);
  await expect(pictures().getByText("9 out of 10")).toBeVisible();
  await pictures().getByRole("button", { name: "Apply for 2 credits" }).click();
  await expect(page.getByRole("img", { name: "Picture 1, version 2" })).toBeVisible();
  expect((await creativeState(request)).credits).toBe(110);
  await pictures().getByRole("button", { name: /^Picture 2/ }).click();
  await pictures().getByRole("button", { name: "Keep it as it is" }).click();
  await expect(pictures().getByText("You kept it as it is.")).toBeVisible();
  expect((await creativeState(request)).credits).toBe(110);
});

test("a teammate's change, a new price and missing credits are explained", async ({ request }) => {
  const id = await seedAds(request, "ads");
  await open(id);
  await content(request, { touch: true, campaignId: id });
  await next().getByRole("button", { name: "Use Picture 1 with Text 1" }).click();
  await expect(next().getByRole("alert")).toBeVisible();
  await expect(page.getByRole("img", { name: "Picture 1, version 2" })).toBeVisible();
  await creative(request, { rateVersion: 2 });
  await pictures().getByRole("button", { name: "Apply for 2 credits" }).click();
  await expect(pictures().getByRole("alert")).toContainText("The price changed.");
  await creative(request, { credits: 1 });
  await page.reload();
  await expect(pictures().getByRole("button", { name: "Apply for 2 credits" })).toBeDisabled();
  await expect(pictures().getByText("You have 1 credit.")).toBeVisible();
});

test("a repeat after a lost answer makes one set", async ({ request }) => {
  const id = await seedCreative(request, "fitted");
  await open(id);
  await creative(request, { lose: true });
  await page.getByRole("button", { name: "Make ads for 8 credits" }).click();
  await expect(page.getByRole("img", { name: "Picture 1, version 1" }).or(page.getByRole("alert").filter({ hasText: "AdAura could not be reached." }))).toBeVisible();
  expect((await contentState(request, id)).sets).toHaveLength(1);
  expect(new Set(await sentKeys(request)).size).toBe(1);
});

test("changed photos set the ads aside, and missing inputs lead to their step", async ({ request }) => {
  const id = await seedAds(request, "selected");
  await creative(request, { clearModel: true, campaignId: id });
  await open(id);
  await expect(page.getByText("so they can no longer be used.")).toBeVisible();
  await expect(next().getByRole("button")).toHaveCount(0);
  await open(await seedCreative(request, "fitting"));
  await expect(page.getByRole("link", { name: "Check and use a fitting" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Make ads/ })).toHaveCount(0);
  await open(await seedCreative(request));
  await expect(page.getByRole("link", { name: "Add your product photos" })).toBeVisible();
});

test("a Viewer looks through the ads and changes nothing", async ({ request }) => {
  await open(await seedAds(request, "selected", { role: "viewer" }));
  await pictures().getByRole("button", { name: /^Picture 2/ }).click();
  await expect(page.getByRole("img", { name: "Picture 2, version 1" })).toBeVisible();
  for (const name of [/^Use Picture/, /^Apply/, "Make more ads"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
});
