import { mkdir, writeFile } from "node:fs/promises";
import { clerkSetup } from "@clerk/testing/playwright";
import { test as setup } from "@playwright/test";
import { ensureIdentityFixtures } from "./support/clerk-admin";
import { clerkTestsEnabled, fixturesFile } from "./support/identity";

setup.describe.configure({ mode: "serial" });

setup("Clerk testing token and identity fixtures", async () => {
  if (!clerkTestsEnabled()) {
    console.log("Clerk e2e skipped: secrets not configured");
    return;
  }
  // A Testing Token lets the browser past Clerk's bot protection in the development instance.
  await clerkSetup();
  const fixtures = await ensureIdentityFixtures();
  await mkdir("playwright/.clerk", { recursive: true });
  await writeFile(fixturesFile, JSON.stringify(fixtures, null, 2));
});
