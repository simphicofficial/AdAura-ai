// Captures the main screens for design review. Usage: node tests/visual/capture.mjs <outDir> [baseURL]
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";
import { clerk, clerkSetup } from "@clerk/testing/playwright";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
process.env.CLERK_PUBLISHABLE_KEY ??= process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const out = process.argv[2] ?? "test-results/visual";
const base = process.argv[3] ?? "http://localhost:3010";
mkdirSync(out, { recursive: true });
const fx = JSON.parse(readFileSync("playwright/.clerk/fixtures.json", "utf8"));

await clerkSetup();
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
const mobile = process.env.CAPTURE_MOBILE === "1";
const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
await page.goto(`${base}/sign-in`);
await page.waitForSelector(".cl-formButtonPrimary", { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/sign-in.png` });
await clerk.signIn({ page, emailAddress: fx.owner.email });
await page.waitForFunction(() => Boolean(window.Clerk?.session));
await page.evaluate((o) => window.Clerk.setActive({ organization: o }), fx.businessA.id);
// Campaign screens are added when the stub API is running; against a real API, pass them as extra paths.
const campaigns = await fetch("http://127.0.0.1:8109/__stub/campaigns").then((r) => r.json()).catch(() => null);
const first = campaigns?.campaigns?.[0]?.id ?? campaigns?.[0]?.id;
const routes = [
  ["desk", "/desk"],
  ["occasions", "/occasions"],
  ["brand", "/brand"],
  ["new", "/campaigns/new"],
  // Preview screens (sample data until their API is wired).
  ["performance", "/performance"],
  ["accounts", "/accounts"],
  ["billing", "/billing"],
  // billing-readonly: set with POST /__stub/billing?state=readonly before capturing.
  ["notifications", "/notifications"],
  ["organization", "/organization"],
];
if (first) {
  routes.push(["campaign", `/campaigns/${first}`], ["plan", `/campaigns/${first}/plan`]);
  for (const step of ["products", "model", "fitting", "studio", "review", "publish"]) routes.push([step, `/campaigns/${first}/${step}`]);
  routes.push(["studio-empty", `/campaigns/${first}/studio?state=empty`], ["publish-partial", `/campaigns/${first}/publish?state=partial`]);
}
for (const extra of process.argv.slice(4)) routes.push([extra.replace(/\W+/g, "_"), extra]);
for (const [name, path] of routes) {
  await page.goto(`${base}${path}`);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
}
console.log(JSON.stringify({ first, routes: routes.map((r) => r[1]) }));
await browser.close();
