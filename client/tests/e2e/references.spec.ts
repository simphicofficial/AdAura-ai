import { expect, test } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo } from "./support/identity";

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

test("saves zero and three references and shows each status", async ({ page }) => {
  await page.goto(`${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await expect(panel.getByText("No competitor references yet.")).toBeVisible();
  for (const [i, url] of ["https://a.example", "https://b.example", "https://c.example"].entries())
    await panel.getByLabel(`Competitor website ${i + 1}`).fill(url);
  await panel.getByRole("button", { name: "Save references" }).click();
  await expect(panel.getByText("Reading", { exact: true })).toHaveCount(3);
  await expect(panel.getByLabel("Competitor website 4")).toHaveCount(0);
  // The background read finishes and the page refreshes to show each one as ready.
  await expect(panel.getByText("Ready", { exact: true })).toHaveCount(3);
});

test("a failed reference shows its reason, offers retry and does not block planning", async ({ page }) => {
  await page.goto(`${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await panel.getByLabel("Competitor website 1").fill("https://unreachable.example");
  await panel.getByRole("button", { name: "Save references" }).click();
  await expect(panel.getByText("Could not read")).toBeVisible();
  await expect(panel.getByText("The site could not be reached.")).toBeVisible();
  await expect(panel.getByText("Campaigns can still be planned without it.")).toBeVisible();
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByText("Reading", { exact: true })).toBeVisible();
});

test("an invalid address shows the field error under that input", async ({ page }) => {
  await page.goto(`${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await panel.getByLabel("Competitor website 2").fill("http://localhost");
  await panel.getByRole("button", { name: "Save references" }).click();
  await expect(panel.getByLabel("Competitor website 2")).toHaveAttribute("aria-invalid", "true");
  await expect(panel.getByText("Enter a public website address.").first()).toBeVisible();
});

test("incomplete businesses can manage references in Brand settings", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: false } });
  await page.goto(`${origin}/brand?tab=competitors`);
  await expect(page.getByRole("region", { name: "Competitor references" })).toBeVisible();
});

test("a Viewer sees the references without inputs", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { role: "viewer" } });
  await page.goto(`${origin}/brand?tab=competitors`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save references" })).toHaveCount(0);
});
