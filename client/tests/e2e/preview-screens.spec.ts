import { expect, test } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";
import { choose } from "./support/select";

// The screens built ahead of their API (P3 creative, publishing, performance, accounts, billing,
// notifications). They show sample data; this checks each renders, says so, and keeps its key states.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";
let id = "";

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3 } });
  const stub = await (await request.get(`${stubApi}/__stub/campaigns`)).json();
  id = stub.campaigns.find((c: { name: string }) => c.name === "Autumn edit · Emerald").id;
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test("each campaign step screen renders and is labelled as a preview", async ({ page }) => {
  const steps: [string, string][] = [
    ["publish", "Publishing account"],
  ];
  for (const [path, heading] of steps) {
    await page.goto(`${origin}/campaigns/${id}/${path}`);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Design preview" })).toBeVisible();
  }
});

test("publishing is blocked for an expired account and allowed after approval", async ({ page }) => {
  await page.goto(`${origin}/campaigns/${id}/publish`);
  const submit = page.getByRole("button", { name: "Submit approved campaign" });
  await choose(page.getByLabel("Ad account"), "Zariya Bridal (reconnect needed)");
  await expect(page.getByText("This account can't publish until it is reconnected.")).toBeVisible();
  await expect(submit).toBeDisabled();
  await choose(page.getByLabel("Ad account"), "Zariya Fashion · Main (connected)");
  await page.getByLabel(/I approve this campaign for submission to Meta/).check();
  await expect(submit).toBeEnabled();
});

test("the sidebar reaches performance, accounts, billing and notifications", async ({ page }) => {
  await page.goto(`${origin}/desk`);
  const nav: [string | RegExp, string][] = [
    ["Performance", "Campaign performance"],
    ["Settings", "Business settings"],
    [/^Billing:/, "Billing"],
  ];
  for (const [link, heading] of nav) {
    await page.getByRole("complementary", { name: "Workspace navigation" }).or(page.locator('[data-slot="sidebar"]')).getByRole("link", { name: link }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
  await page.getByRole("link", { name: "Settings", exact: true }).first().click();
  await page.getByRole("link", { name: "Ad accounts", exact: true }).first().click();
  await expect(page).toHaveURL(/\/accounts$/);
  await page.getByRole("link", { name: /Inbox \d+ unread/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your inbox." })).toBeVisible();
});

test("billing shows the real plan and turns read-only after a failed renewal", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/billing?state=active`);
  await page.goto(`${origin}/billing`);
  await expect(page.getByRole("region", { name: "Billing summary" })).toContainText("Starter");
  await expect(page.getByRole("region", { name: "Billing summary" })).toContainText("112");
  await page.locator("#credits summary").click();
  // Prices come from GET /v1/billing/rates, not from sample data.
  const prices = page.getByRole("table", { name: "Credit cost of each action" });
  await expect(prices.getByRole("row", { name: /Regenerate a visual/ })).toContainText("2");
  await expect(prices.getByRole("row", { name: /Replacement for a declining ad/ })).toContainText("3");
  await page.getByRole("button", { name: "Compare plans" }).click();
  await expect(page.getByRole("article", { name: "Growth plan" })).toContainText("$49.00");
  // A cancel scheduled in the Paddle portal: the plan ends, it does not renew.
  await request.post(`${stubApi}/__stub/billing?state=canceling`);
  await page.goto(`${origin}/billing`);
  const summary = page.getByRole("region", { name: "Billing summary" });
  await expect(summary).toContainText("Ends 15 Jan 2027");
  await expect(summary).not.toContainText("Renews");
  await expect(page.getByText("Unused credits expire 15 Jan 2027")).toBeVisible();
  await request.post(`${stubApi}/__stub/billing?state=readonly`);
  await page.goto(`${origin}/billing`);
  await expect(page.getByRole("alert").filter({ hasText: "Your renewal payment failed on" })).toBeVisible();
  await page.goto(`${origin}/desk`);
  await expect(page.getByRole("alert").filter({ hasText: "This workspace is read-only." })).toBeVisible();
  await page.goto(`${origin}/billing`);
  await expect(page.getByRole("button", { name: "Update payment method" })).toBeVisible();
  await request.post(`${stubApi}/__stub/billing?state=active`);
});

test("the Owner upgrades, moves down at the renewal and undoes it", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/billing?state=declined`);
  await page.goto(`${origin}/billing`);
  const summary = page.getByRole("region", { name: "Billing summary" });
  const dialog = page.getByRole("dialog");

  // A declined card changes nothing and points to the payment method.
  await page.getByRole("button", { name: "Compare plans" }).click();
  await page.getByRole("button", { name: "Choose Growth" }).click();
  await expect(dialog).toContainText("$15.00");
  await expect(dialog).toContainText("150");
  await expect(dialog).toContainText("$49.00 and 400 credits a month");
  await dialog.getByRole("button", { name: "Pay $15.00 and upgrade" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Your card was declined.");
  await expect(dialog.getByRole("button", { name: "Update payment method" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await request.post(`${stubApi}/__stub/billing?state=active`);
  await page.getByRole("button", { name: "Choose Growth" }).click();
  await dialog.getByRole("button", { name: "Pay $15.00 and upgrade" }).click();
  await expect(page.getByText("Payment confirmed.")).toBeVisible();
  await expect(summary).toContainText("Growth");
  await page.locator("#credits summary").click();
  // Used is measured against the 250 credits this month was given, not Growth's 400.
  await expect(page.getByRole("meter", { name: "Monthly credits used" })).toHaveAttribute("aria-valuemax", "250");

  // Down: Growth stays until the renewal, with a warning about the limits in use.
  await page.getByRole("button", { name: "Compare plans" }).click();
  await page.getByRole("button", { name: "Choose Starter" }).click();
  await expect(dialog).toContainText("You keep Growth");
  await expect(dialog).toContainText("You use more campaign slots than Starter includes.");
  await dialog.getByRole("button", { name: "Switch to Starter" }).click();
  await expect(page.getByText("Growth until 15 Jan 2027, then Starter.")).toBeVisible();
  await expect(summary).toContainText("Growth");

  // Undone for free.
  await page.getByRole("button", { name: "Keep Growth" }).first().click();
  await expect(dialog).toContainText("$0.00");
  await dialog.getByRole("button", { name: "Keep Growth" }).click();
  await expect(page.getByText("Change confirmed.")).toBeVisible();
  await expect(page.getByText("Growth until 15 Jan 2027, then Starter.")).toBeHidden();
  await request.post(`${stubApi}/__stub/billing?state=active`);
});

test("demo inbox filters, read state and keyboard navigation stay in sync", async ({ page }) => {
  await page.goto(`${origin}/notifications`);
  const events = page.locator(".ix-event");
  const search = page.getByRole("searchbox");
  const unread = page.getByRole("button", { name: "Unread", exact: true });
  await expect(events).toHaveCount(6);
  await search.fill("courtyard");
  await expect(events).toHaveCount(2);
  await page.getByRole("button", { name: /^Results/ }).click();
  await expect(events).toHaveCount(1);
  await search.fill("no-match-123");
  await expect(page.getByText("No matching notifications")).toBeVisible();
  await page.getByText("Show all notifications").click();
  await unread.click();
  await expect(events).toHaveCount(3);
  await events.first().press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(unread).toBeFocused();
  await expect(events).toHaveCount(2);
  await expect(page.getByRole("link", { name: /Inbox 2 unread/ })).toBeVisible();
  await events.first().click();
  await page.getByRole("button", { name: "Mark as unread" }).click();
  await expect(events).toHaveCount(2);
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByText(/all caught up/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Mark all read" })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 860 });
  await page.getByRole("combobox", { name: "Notification category" }).selectOption("Schedule");
  await expect(events).toHaveCount(1);
  await events.first().click();
  await expect(page.getByRole("dialog").getByRole("link")).toHaveAttribute("href", "/occasions");
});

test("performance filters update the chart, calculator and exported rows", async ({ page }) => {
  await page.goto(origin + "/performance");
  await expect(page.getByRole("button", { name: "Clicks 1,001" })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Campaign", { exact: true }).selectOption("textures");
  await page.getByLabel("Platform", { exact: true }).selectOption("Instagram");
  await page.getByLabel("Report period").selectOption("30");
  await page.getByLabel("Grouping").selectOption("Weekly");
  await page.getByRole("button", { name: /^ROAS [0-9]/ }).click();
  await expect(page.getByLabel("Chart metric")).toHaveValue("roas");
  await page.getByLabel("Explore ROAS").press("ArrowLeft");
  await page.getByLabel("Conversion rate (%)").fill("5");
  await expect(page.getByText("PKR 68,950")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export CSV/ }).click();
  const csv = await (await download).createReadStream();
  const lines = (await csv.toArray()).join("").split("\r\n");
  expect(lines).toHaveLength(31);
  expect(lines.slice(1).every(line => line.startsWith('"Winter textures","Instagram"'))).toBe(true);
  await page.goto(origin + "/performance?state=empty");
  await expect(page.getByRole("button", { name: /Export CSV/ })).toBeDisabled();
  await page.getByRole("button", { name: /Explore sample campaigns/ }).click();
  await expect(page.getByRole("heading", { name: "Performance trend" })).toBeVisible();
});

test("Ad accounts groups channels, supports demo edits and respects preview restrictions", async ({ page }) => {
  await page.goto(origin + "/accounts");
  const main = page.getByRole("region", { name: "Noor Threads, Main" });
  const bridal = page.getByRole("region", { name: "Noor Bridal" });
  await expect(main.getByRole("article")).toHaveCount(2);
  await expect(bridal.getByText("Expired", {exact:true})).toHaveCount(2);
  await page.getByRole("alert").getByRole("button", { name: "Reconnect" }).click();
  await expect(bridal.getByText("Connected", {exact:true})).toHaveCount(2);
  await main.getByRole("button", {name:"Edit profile"}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Instagram profile").fill("@sample");
  await dialog.getByRole("button", {name:"Save changes"}).click();
  await expect(main.getByText("@sample")).toBeVisible();
  await main.getByRole("button", {name:"Manage account"}).click();
  await dialog.getByRole("button", {name:"Disconnect"}).click();
  await dialog.getByRole("button", {name:/Disconnect Noor/}).click();
  await expect(page.getByText("1 of 3 slots used")).toBeVisible();
  await page.goto(origin + "/accounts?state=limit");
  await page.getByRole("button", {name:"Connect account",exact:true}).click();
  await expect(dialog.getByRole("link")).toHaveAttribute("href", "/billing");
  await page.keyboard.press("Escape");
  await page.goto(origin + "/accounts?state=viewer");
  await expect(main.getByRole("button", {name:"View account"})).toBeVisible();
  await expect(page.getByRole("button", {name:/Reconnect|Edit page|Edit profile|Connect account/})).toHaveCount(0);
});
