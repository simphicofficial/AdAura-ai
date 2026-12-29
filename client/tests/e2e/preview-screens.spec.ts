import { expect, test } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

// The screens built ahead of their API (P3 creative, publishing, performance, accounts, billing,
// notifications). They show sample data; this checks each renders, says so, and keeps its key states.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3 } });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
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
  await page.getByRole("link", { name: /^Inbox/ }).click();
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
  const card = (name: string) => page.getByRole("article", { name: `${name} plan` });
  await expect(card("Growth")).toContainText("USD 49 / month");
  // One card is dark, as on the landing page: the business's own plan.
  await expect(page.locator(".price-grid .featured")).toHaveCount(1);
  await expect(card("Starter")).toHaveClass("featured");
  await expect(card("Starter")).toContainText("Current");
  await expect(card("Scale")).toContainText("Custom");
  await card("Scale").getByRole("button", { name: "Talk to us" }).click();
  await expect(page.getByText("Scale is a custom plan.")).toBeVisible();
  // The catalog's "SANDBOX TEST - " label is for the team, not for customers.
  await expect(page.locator("body")).not.toContainText("SANDBOX TEST");
  // Without a plan, the plans are already open and the dark card is the recommended one.
  await request.post(`${stubApi}/__stub/billing?state=none`);
  await page.goto(`${origin}/billing`);
  await expect(card("Growth")).toHaveClass("featured");
  await expect(card("Growth")).toContainText("Recommended");
  await expect(card("Growth").getByRole("button", { name: "Choose Growth" })).toBeVisible();
  await expect(page.locator(".price-grid .featured")).toHaveCount(1);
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

test("performance filters update the chart, calculator and exported rows", async ({ page }) => {
  await page.goto(origin + "/performance");
  await expect(page.getByLabel("Design preview")).toContainText("Preview");
  await expect(page.getByRole("button", { name: "Clicks 1,001" })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Campaign", { exact: true }).selectOption("textures");
  await expect(page.locator("main")).not.toContainText(/instagram/i);
  await page.getByLabel("Report period").selectOption("30");
  await page.getByLabel("Grouping").selectOption("Weekly");
  await page.getByRole("button", { name: /^ROAS [0-9]/ }).click();
  await expect(page.getByLabel("Chart metric")).toHaveValue("roas");
  await page.getByLabel("Explore ROAS").press("ArrowLeft");
  await page.getByLabel("Conversion rate (%)").fill("5");
  // 607 clicks × 5% × $35.
  await expect(page.getByText("$1,062")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export CSV/ }).click();
  const csv = await (await download).createReadStream();
  const lines = (await csv.toArray()).join("").split("\r\n");
  expect(lines).toHaveLength(31);
  expect(lines.slice(1).every(line => line.startsWith('"Winter textures","Facebook"'))).toBe(true);
  await page.goto(origin + "/performance?state=empty");
  await expect(page.getByRole("button", { name: /Export CSV/ })).toBeDisabled();
  await page.getByRole("button", { name: /Explore sample campaigns/ }).click();
  await expect(page.getByRole("heading", { name: "Performance trend" })).toBeVisible();
});

test("Ad accounts shows the Page and the ad account, supports demo edits and respects preview restrictions", async ({ page }) => {
  await page.goto(origin + "/accounts");
  await expect(page.getByLabel("Design preview")).toContainText("Preview");
  const main = page.getByRole("region", { name: "Noor Threads, Main" });
  const bridal = page.getByRole("region", { name: "Noor Bridal" });
  await expect(main.getByRole("article")).toHaveCount(2);
  await expect(bridal.getByText("Expired", {exact:true})).toHaveCount(2);
  await page.getByRole("alert").getByRole("button", { name: "Reconnect" }).click();
  await expect(bridal.getByText("Connected", {exact:true})).toHaveCount(2);
  await expect(page.locator("main")).not.toContainText(/instagram/i);
  await main.getByRole("button", {name:"Edit page"}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Facebook Page").fill("Sample Page");
  await dialog.getByRole("button", {name:"Save changes"}).click();
  await expect(main.getByText("Sample Page")).toBeVisible();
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
  await expect(page.getByRole("button", {name:/Reconnect|Edit page|^Manage$|Connect account/})).toHaveCount(0);
});
