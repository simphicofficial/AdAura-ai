import { expect, test, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose } from "./support/select";

// FR-004 and FR-005 on the team screen, against the stub API's colleagues, removed member and invitations.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { role: "owner", brandComplete: true } });
  await request.post(`${stubApi}/__stub/team-reset`);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
  await page.goto(`${origin}/organization?tab=team`);
});

const list = (page: Page) => page.getByRole("list", { name: "Team members" });
const rows = (page: Page) => list(page).getByRole("listitem");
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const open = async (page: Page, who: string) => {
  await page.getByRole("button", { name: `View ${who}` }).click();
  return page.getByRole("dialog");
};

test("members and pending invitations are listed; removed members and withdrawn invitations are not", async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1, name: "Team management." })).toBeVisible();
  await expect(rows(page)).toHaveCount(4);
  await expect(row(page, "E2E Owner")).toContainText("(you)");
  await expect(row(page, "Hina Malik")).toContainText("Editor");
  await expect(row(page, "Zain Ali")).toContainText("Viewer");
  await expect(row(page, "new.hire@example.com")).toContainText("Pending");
  await expect(list(page)).not.toContainText("Sara Khan");
  await expect(list(page)).not.toContainText("withdrawn@example.com");
  await expect(page.getByText("3 members · 1 pending invitation")).toBeVisible();
});

test("search and filters narrow the list and can be cleared", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search name or email" });
  await search.fill("hina");
  await expect(rows(page)).toHaveCount(1);
  await search.fill("");
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Pending" });
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("combobox", { name: "Role" }).selectOption({ label: "Viewer" });
  await expect(page.getByText("No matching members")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(rows(page)).toHaveCount(4);
});

test("an Owner invites someone, and inviting a member is refused with the address kept", async ({ page }) => {
  await page.getByRole("button", { name: "Invite member" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite a member" });
  const email = dialog.getByLabel("Email address");
  await email.fill("hina@example.com");
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("That person is already a member of this business.");
  await expect(email).toHaveValue("hina@example.com");

  await email.fill("second.hire@example.com");
  await choose(dialog.getByRole("combobox", { name: "Role" }), "Viewer");
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Invitation sent to second.hire@example.com.")).toBeVisible();
  await expect(row(page, "second.hire@example.com")).toContainText("Viewer");
  await page.reload();
  await expect(rows(page)).toHaveCount(5);
});

test("an Owner cancels a pending invitation", async ({ page }) => {
  const dialog = await open(page, "new.hire@example.com");
  await dialog.getByRole("button", { name: "Cancel invitation" }).click();
  await dialog.getByRole("button", { name: "Cancel invitation" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Invitation cancelled.")).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
});

test("an Owner changes a role and removes a member", async ({ page }) => {
  let dialog = await open(page, "Zain Ali");
  await dialog.getByRole("button", { name: "Change role" }).click();
  await choose(dialog.getByRole("combobox", { name: "Role" }), "Editor");
  await dialog.getByRole("button", { name: "Save role" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Zain Ali is now an Editor.")).toBeVisible();
  await expect(row(page, "Zain Ali")).toContainText("Editor");

  dialog = await open(page, "Hina Malik");
  await dialog.getByRole("button", { name: "Remove member" }).click();
  await dialog.getByRole("button", { name: "Remove member" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Hina Malik was removed.")).toBeVisible();
  await page.reload();
  await expect(rows(page)).toHaveCount(3);
});

test("a stale change and removing the last Owner are refused with the reason", async ({ page, request }) => {
  let dialog = await open(page, "Zain Ali");
  await request.post(`${stubApi}/__stub/team-touch?id=mem_zain`);
  await dialog.getByRole("button", { name: "Remove member" }).click();
  await dialog.getByRole("button", { name: "Remove member" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("This member changed since you loaded it. Refresh and try again.");
  await page.keyboard.press("Escape");
  await expect(rows(page)).toHaveCount(4);

  dialog = await open(page, "E2E Owner");
  await expect(dialog.getByRole("button", { name: "Remove member" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Change role" }).click();
  await choose(dialog.getByRole("combobox", { name: "Role" }), "Viewer");
  await dialog.getByRole("button", { name: "Save role" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("A business needs at least one Owner. Make someone else Owner first.");
});

test("a change made offline is reported as not saved", async ({ page, context }) => {
  const dialog = await open(page, "Zain Ali");
  await dialog.getByRole("button", { name: "Remove member" }).click();
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Remove member" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("That change could not be saved. Try again in a moment.");
  await context.setOffline(false);
});

test("creating a business while offline is reported as not created", async ({ page, context }) => {
  // The sign-in helper sends Clerk requests from outside the browser, which would ignore "offline".
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await page.getByRole("button", { name: "Open business switcher" }).click();
  await page.getByRole("menuitem", { name: "Create a business" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a business" });
  await dialog.getByLabel("Business name").fill("Offline Business");
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Create business" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("The business could not be created. Try again in a moment.");
  await context.setOffline(false);
});

test("a message about one business is gone after switching to another", async ({ page }) => {
  const { businessB } = loadFixtures();
  const dialog = await open(page, "new.hire@example.com");
  await dialog.getByRole("button", { name: "Cancel invitation" }).click();
  await dialog.getByRole("button", { name: "Cancel invitation" }).click();
  await expect(page.getByText("Invitation cancelled.")).toBeVisible();
  await page.evaluate((organization) => window.Clerk!.setActive({ organization }), businessB.id);
  await expect(page.getByText("Invitation cancelled.")).toHaveCount(0);
});

test("unsaved business details are dropped on switching business", async ({ page }) => {
  const { businessB } = loadFixtures();
  await page.getByRole("tab", { name: "Business" }).click();
  const zone = page.getByLabel("Time zone");
  const saved = await zone.inputValue();
  await zone.selectOption("Asia/Dubai");
  await page.evaluate((organization) => window.Clerk!.setActive({ organization }), businessB.id);
  await expect(zone).toHaveValue(saved);
});

test("an Owner who loses the role while inviting is told, and keeps the address", async ({ page, request }) => {
  await page.getByRole("button", { name: "Invite member" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite a member" });
  await dialog.getByLabel("Email address").fill("late@example.com");
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { role: "viewer" } });
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Only an Owner can manage the team.");
  await expect(dialog.getByLabel("Email address")).toHaveValue("late@example.com");
});

test("a list that cannot be read is reported, not shown as empty", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/team-fail?list=invitations`);
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Pending invitations could not be loaded." })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  await request.post(`${stubApi}/__stub/team-fail?list=members`);
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "The team could not be loaded." })).toBeVisible();
  await expect(list(page)).toHaveCount(0);
});

test("an Editor sees the team but cannot change it", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { role: "editor" } });
  await page.reload();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Invite member" })).toHaveCount(0);
  await expect(page.getByText("You have Editor access. An Owner manages who is on the team.")).toBeVisible();
  const dialog = await open(page, "Zain Ali");
  await expect(dialog.getByRole("button", { name: /Change role|Remove member/ })).toHaveCount(0);
});

test("links to the old Members and Invitations tabs open Team", async ({ page }) => {
  for (const old of ["members", "invitations"]) {
    await page.goto(`${origin}/organization?tab=${old}`);
    await expect(rows(page)).toHaveCount(4);
  }
});

test("keyboard: a row opens its details and Escape returns to the row", async ({ page }) => {
  const row = page.getByRole("button", { name: "View Zain Ali" });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Member details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(row).toBeFocused();
});

test("browser preferences persist without changing the business identity", async ({page}) => {
  await page.getByRole("tab", {name:"Business"}).click();
  const email = page.getByLabel("Business email");
  const approvals = page.getByRole("switch", {name:"Approvals"});
  await email.fill("store@example.com");
  await approvals.uncheck();
  await page.getByLabel("Currency").selectOption("EUR");
  await page.getByRole("button", {name:"Save changes"}).first().click();
  await expect(page.getByText("Business settings saved.")).toBeVisible();
  await page.reload();
  await expect(email).toHaveValue("store@example.com");
  await expect(approvals).not.toBeChecked();
  await expect(page.getByLabel("Currency")).toHaveValue("EUR");
  await email.fill("other@example.com");
  await page.getByRole("button", {name:"Discard"}).click();
  await expect(email).toHaveValue("store@example.com");
});
