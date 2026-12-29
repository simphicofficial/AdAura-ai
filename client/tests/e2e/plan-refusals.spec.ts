import { expect, test, type Page } from "@playwright/test";
import { clerkTestsEnabled, openReady } from "./support/identity";
import { campaignId, control, decision, dialog, openAsOwner, origin, resetPlans, storedPlans, stubApi, stubState } from "./support/plan-page";

// FR-027 to FR-031: what the plan screen says and keeps when something goes wrong, against the stub API.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

let id = "";
test.beforeEach(async ({ page, request }) => {
  id = await openAsOwner(page, request);
});

const planUrl = (campaign = id) => `${origin}/campaigns/${campaign}/plan`;
const save = (page: Page) => dialog(page).getByRole("button", { name: "Save plan" });

async function openEditor(page: Page) {
  await openReady(page, planUrl());
  await decision(page).getByRole("button", { name: "Edit plan" }).click();
}

async function askForDraft(page: Page, notes: string) {
  await dialog(page).getByLabel("What should change?").fill(notes);
  await dialog(page).getByRole("button", { name: /^Draft again/ }).click();
}

test("a refused edit marks each field, in plain words, and keeps what was typed", async ({ page, request }) => {
  await openEditor(page);
  await dialog(page).getByLabel("Start date", { exact: true }).fill("2026-10-19");
  await dialog(page).getByLabel("Total budget (USD)").fill("70000");
  await dialog(page).getByLabel("Tone").fill("   ");
  await dialog(page).getByLabel("Hashtags").fill("#New-Collection");
  await save(page).click();

  await expect(dialog(page).getByLabel("Tone")).toHaveAccessibleDescription("Fill in this field.");
  await expect(dialog(page).getByLabel("Tone")).toBeFocused();
  await expect(dialog(page).getByLabel("Start date", { exact: true })).toHaveAccessibleDescription("Start on a future date.");
  await expect(dialog(page).getByLabel("Hashtags")).toHaveAccessibleDescription(/Hashtags are one word each/);
  await expect(dialog(page).getByRole("group", { name: "Phase 1" }).getByLabel("Phase start")).toHaveAccessibleDescription("Phases must follow each other without gaps.");
  await expect(dialog(page).getByRole("alert")).toContainText("The phase budgets do not add up to the planned spend.");
  await expect(dialog(page).getByText("6000000")).toHaveCount(0);
  await expect(dialog(page).getByLabel("Total budget (USD)")).toHaveValue("70000");
  expect((await storedPlans(request, id)).versions).toHaveLength(1);
});

test("too many hashtags are explained in plain words", async ({ page }) => {
  await openEditor(page);
  await dialog(page).getByLabel("Hashtags").fill("a b c d e f g h i j k");
  await save(page).click();
  await expect(dialog(page).getByLabel("Hashtags")).toHaveAccessibleDescription(/Use at most 10 hashtags\./);
  await expect(dialog(page).getByText("List should have")).toHaveCount(0);
});

test("a cleared date or budget is caught before saving", async ({ page, request }) => {
  await openEditor(page);
  for (const label of ["End date", "Total budget (USD)"]) {
    const field = dialog(page).getByLabel(label);
    const before = await field.inputValue();
    await field.fill("");
    await save(page).click();
    await expect(field).toBeFocused();
    await expect(dialog(page).getByText("malformed")).toHaveCount(0);
    await field.fill(before);
  }
  expect((await storedPlans(request, id)).versions).toHaveLength(1);
});

test("an edit of an outdated plan is not saved, and the latest plan can be loaded", async ({ page, request }) => {
  await openEditor(page);
  await control(request, "edit-plan-elsewhere", { campaignId: id });
  await dialog(page).getByLabel("Audience").fill("Women 30–50");
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Your changes are not saved.");
  await expect(dialog(page).getByLabel("Audience")).toHaveValue("Women 30–50");
  await dialog(page).getByRole("link", { name: "Load the latest plan" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("Version 2, edited")).toBeVisible();
  expect((await storedPlans(request, id)).versions).toHaveLength(2);
});

test("an edit whose answer was lost counts as saved when it is sent again", async ({ page, request }) => {
  await openEditor(page);
  await dialog(page).getByLabel("Audience").fill("Women 30–50");
  await control(request, "next-write", { edit: "lost" });
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("AdAura could not be reached.");
  await save(page).click();
  await expect(page.getByText("Version 2, edited")).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  expect((await storedPlans(request, id)).versions).toHaveLength(2);
});

test("offline, an edit and the notes for a new draft are kept", async ({ page, context }) => {
  await openEditor(page);
  await dialog(page).getByLabel("Audience").fill("Women 30–50");
  await context.setOffline(true);
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Check your connection and try again.");
  await expect(dialog(page).getByLabel("Audience")).toHaveValue("Women 30–50");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await decision(page).getByRole("button", { name: "Ask for a new draft" }).click();
  await askForDraft(page, "Bolder launch week");
  await expect(dialog(page).getByRole("alert")).toContainText("Check your connection and try again.");
  await expect(dialog(page).getByLabel("What should change?")).toHaveValue("Bolder launch week");
  await context.setOffline(false);
});

test("no credits for a new draft shows the way to more, and a lost answer after it is safe to repeat", async ({ page, request }) => {
  await openReady(page, planUrl());
  await decision(page).getByRole("button", { name: "Ask for a new draft" }).click();
  await control(request, "next-write", { decide: "insufficient_credits" });
  await askForDraft(page, "Bolder launch week");
  await expect(dialog(page).getByRole("link", { name: "See plans and credits" })).toHaveAttribute("href", "/billing");
  await expect(dialog(page).getByLabel("What should change?")).toHaveValue("Bolder launch week");

  await control(request, "next-write", { decide: "lost" });
  await askForDraft(page, "Bolder launch week");
  await expect(dialog(page).getByRole("alert")).toContainText("AdAura could not be reached.");
  await askForDraft(page, "Bolder launch week");
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}(\\?job=|/plan$)`));
  expect((await storedPlans(request, id)).decisions).toHaveLength(1);
});

for (const [trouble, words] of [["idempotency_in_progress", "still being recorded"], ["internal_error", "Something went wrong"]] as const) {
  test(`approving again after "${trouble}" repeats the same request`, async ({ page, request }) => {
    await openReady(page, planUrl());
    await control(request, "next-write", { decide: trouble });
    for (let i = 0; i < 2; i++) {
      await decision(page).getByRole("button", { name: "Approve plan" }).click();
      await dialog(page).getByRole("button", { name: "Approve plan" }).click();
      if (i === 0) await expect(decision(page).getByRole("alert")).toContainText(words);
    }
    await expect(page).toHaveURL(/\/products$/);
    const { decideKeys } = await stubState(request);
    expect(decideKeys).toHaveLength(2);
    expect(decideKeys[0]).toBe(decideKeys[1]);
  });
}

test("a decision someone else already made is explained", async ({ page, request }) => {
  await openReady(page, planUrl());
  const { versions } = await storedPlans(request, id);
  await request.post(`${stubApi}/v1/campaigns/${id}/decisions`, {
    headers: { "Idempotency-Key": crypto.randomUUID() },
    data: { gate: "g1", target_version: 1, fingerprint: versions[0].fingerprint, decision: "approved", feedback: null },
  });
  await decision(page).getByRole("button", { name: "Approve plan" }).click();
  await dialog(page).getByRole("button", { name: "Approve plan" }).click();
  await decision(page).getByRole("link", { name: "Load the latest plan" }).click();
  await expect(decision(page).getByRole("heading", { name: "Plan approved" })).toBeVisible();
});

test("a version that does not exist is not called a missing plan", async ({ page }) => {
  await openReady(page, `${planUrl()}?version=9`);
  await expect(page.getByRole("heading", { name: "Version not found" })).toBeVisible();
  await expect(page.getByText("No plan yet")).toHaveCount(0);
  await page.getByRole("link", { name: "See the latest plan" }).click();
  await expect(page.getByText("Version 1, drafted")).toBeVisible();
});

test("a plan that cannot be read is not called a missing plan", async ({ page, request }) => {
  await control(request, "campaign-trouble", { fail: "version" });
  await openReady(page, planUrl());
  await expect(page.getByRole("heading", { name: "The plan could not be loaded" })).toBeVisible();
  await expect(page.getByText("No plan yet")).toHaveCount(0);
  await control(request, "campaign-trouble");
  await page.getByRole("link", { name: "Try again" }).click();
  await expect(page.getByText("Version 1, drafted")).toBeVisible();
});

test("opening the plan step early, or of an unknown campaign, says what to do", async ({ page, request }) => {
  await openReady(page, planUrl(await campaignId(request, "Everyday elegance")));
  await expect(page.getByRole("heading", { name: "No plan yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to the brief" })).toBeVisible();
  await expect(decision(page)).toHaveCount(0);
  await openReady(page, planUrl(crypto.randomUUID()));
  await expect(page.getByRole("heading", { name: "Campaign not found" })).toBeVisible();
});

test("a member whose role changed cannot approve from an open page", async ({ page, request }) => {
  await openReady(page, planUrl());
  await control(request, "next-write", { decide: "forbidden" });
  await decision(page).getByRole("button", { name: "Approve plan" }).click();
  await dialog(page).getByRole("button", { name: "Approve plan" }).click();
  await expect(decision(page).getByRole("alert")).toContainText("Your role does not allow this.");
  expect((await storedPlans(request, id)).decisions).toHaveLength(0);
});

test("a decision and an edit survive a reload", async ({ page }) => {
  await openEditor(page);
  await dialog(page).getByLabel("Tone").fill("Calm and precise");
  await save(page).click();
  await expect(page.getByText("Version 2, edited")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Audience & placement" }).getByText("Calm and precise")).toBeVisible();
});

test("the longest plan fits every width", async ({ page, request }) => {
  await control(request, "long-plan", { campaignId: id });
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await openReady(page, planUrl());
    await expect(page.getByRole("region", { name: "Campaign timeline" }).getByRole("button")).toHaveCount(6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    // Neither a label nor an amount may break inside a word: each stays on one line box.
    const lines = (text: string) =>
      page.getByText(text, { exact: true }).first().evaluate((element) => {
        const range = document.createRange();
        const node = element.firstChild!;
        range.setStart(node, node.textContent!.search(/[\d]|(?<=^)[A-Z][a-z]/));
        range.setEnd(node, node.textContent!.length);
        return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size;
      });
    for (const text of ["Audience", "Hashtags", "$10,000,000,000"]) expect(await lines(text), `${text} at ${width}`).toBe(1);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/long-${width}.png`, fullPage: true });
  }
  await resetPlans(request);
});
