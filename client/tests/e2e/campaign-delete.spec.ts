import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// Deleting a campaign (D66), against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

const campaigns = async (request: APIRequestContext) => ((await (await request.get(`${stubApi}/__stub/campaigns`)).json()) as { campaigns: { id: string; name: string; revision: number }[] }).campaigns;

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3, delivered: true } });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

/** Opens the campaign and chooses Delete in its menu. */
async function askToDelete(page: Page, request: APIRequestContext, name: string) {
  const { id } = (await campaigns(request)).find((each) => each.name.startsWith(name))!;
  await page.goto(`${origin}/campaigns/${id}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("dialog").getByLabel("Action").selectOption("Delete");
  await page.getByRole("dialog").getByRole("button", { name: "Continue" }).click();
  return { id, dialog: page.getByRole("dialog") };
}

test("a draft without used credits is deleted for the team and frees its place", async ({ page, request }) => {
  const before = (await campaigns(request)).length;
  const { id, dialog } = await askToDelete(page, request, "Everyday elegance");
  await expect(dialog.getByRole("heading", { name: "Delete this campaign?" })).toBeVisible();
  await expect(dialog).toContainText("no longer count toward your plan’s campaign limit");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await campaigns(request)).toHaveLength(before);

  const again = await askToDelete(page, request, "Everyday elegance");
  await again.dialog.getByRole("button", { name: "Delete campaign" }).click();
  await expect(page).toHaveURL(`${origin}/campaigns`);
  await expect(page.getByText("Campaign deleted.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Campaigns" }).getByRole("listitem")).toHaveCount(before - 1);
  expect((await campaigns(request)).some((each) => each.id === id)).toBe(false);
});

test("a campaign that used credits says how long it still counts", async ({ page, request }) => {
  const { dialog } = await askToDelete(page, request, "Autumn edit");
  await expect(dialog).toContainText("still counts toward your plan’s campaign limit until");
  await expect(dialog).toContainText("Used credits are not returned.");
});

test("a live campaign must be ended first", async ({ page, request }) => {
  const { dialog } = await askToDelete(page, request, "Summer lawn");
  await expect(dialog).toContainText("End it first");
  await expect(dialog.getByRole("button", { name: "Delete campaign" })).toHaveCount(0);
});

test("a campaign that a teammate changed meanwhile is not deleted", async ({ page, request }) => {
  const { id, dialog } = await askToDelete(page, request, "Everyday elegance");
  await expect(dialog.getByRole("button", { name: "Delete campaign" })).toBeEnabled();
  const { revision } = (await campaigns(request)).find((each) => each.id === id)!;
  await request.patch(`${stubApi}/v1/campaigns/${id}`, { data: { expected_revision: revision, name: "Renamed" } });
  await dialog.getByRole("button", { name: "Delete campaign" }).click();
  await expect(dialog.getByRole("alert")).toContainText("changed since you loaded it");
  expect((await campaigns(request)).some((each) => each.id === id)).toBe(true);
});
