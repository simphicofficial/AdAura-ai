import { expect, test } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, openReady, setupClerkTestingToken, signInTo } from "./support/identity";

// FR-021 to FR-023 screens against the stub API on port 3109.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");
test.describe.configure({ mode: "serial" });

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true } });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

async function add(page: import("@playwright/test").Page, value: string) {
  await page.getByRole("button", { name: "Add competitor" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Brand or website").fill(value);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
}

test("saves zero and three references and shows each status", async ({ page }) => {
  await openReady(page, `${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await expect(panel.getByRole("button", { name: "Remove" })).toHaveCount(0);
  for (const url of ["https://a.example", "https://b.example", "https://c.example"]) {
    await add(page, url);
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  await expect(panel.getByRole("button", { name: "Remove" })).toHaveCount(3);
  // The background read finishes and the page refreshes to show each one as ready.
  await expect(panel.getByText("Ready", { exact: true })).toHaveCount(3);
});

test("a failed reference shows its reason, offers retry and does not block planning", async ({ page }) => {
  await openReady(page, `${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await add(page, "https://unreachable.example");
  await expect(panel.getByText("Could not read")).toBeVisible();
  await expect(panel.getByText("The site could not be reached.")).toBeVisible();
  await expect(panel.getByText("Campaigns can still be planned without it.")).toBeVisible();
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByText("Reading", { exact: true })).toBeVisible();
});

test("an invalid address shows the field error under that input", async ({ page }) => {
  await openReady(page, `${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await add(page, "http://localhost");
  await expect(panel.getByLabel("Brand or website")).toHaveAttribute("aria-invalid", "true");
  await expect(panel.getByText("Enter a public website address.").first()).toBeVisible();
});

test("incomplete businesses can manage references in Brand settings", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: false } });
  await openReady(page, `${origin}/brand?tab=competitors`);
  await expect(page.getByRole("region", { name: "Competitor references" })).toBeVisible();
});

test("a Viewer sees the references without inputs", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { role: "viewer" } });
  await openReady(page, `${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: "Add competitor" })).toHaveCount(0);
});
