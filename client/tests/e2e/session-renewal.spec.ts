import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { clerkTestsEnabled, loadFixtures, setupClerkTestingToken, signInTo, switchTo } from "./support/identity";

// D77: a session token lives 60 seconds and can run out while a read waits for the API to wake. The website
// then asks Clerk for a fresh one and reads once more. Against the stub API, with the real Clerk.
test.skip(!clerkTestsEnabled(), "Clerk e2e skipped: secrets not configured");

const stubApi = "http://127.0.0.1:8109";
const origin = "http://localhost:3109";

type Read = { path: string; session: string; business: string; issued: number; refused: boolean };
/** With `paths`, the next read of each is refused; without, only what happened so far. */
const refuse = async (request: APIRequestContext, data: { paths?: string[]; code?: string; business?: string } = {}) =>
  (await (await request.post(`${stubApi}/__stub/refused-session`, { data })).json()) as { left: string[]; reads: Read[] };

const campaigns = (page: Page) => page.getByRole("list", { name: "Campaigns" }).getByRole("listitem");
/** The list could not be read. The member itself is read separately, so the rest of the page stays. */
const problem = (page: Page) => page.getByRole("heading", { name: "Something went wrong" });

test.beforeEach(async ({ page, request }) => {
  await setupClerkTestingToken({ page });
  await request.post(`${stubApi}/__stub/ready`);
  await request.post(`${stubApi}/__stub/brand-reset`);
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { brandComplete: true, campaigns: 3 } });
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
});

test.afterEach(async ({ request }) => {
  await refuse(request, { paths: [] });
});

test("a session that ran out while the service was waking does not cost the page", async ({ page, request }) => {
  await refuse(request, { paths: ["/v1/me", "/v1/campaigns"] });
  await page.goto(`${origin}/campaigns`);
  await expect(campaigns(page)).toHaveCount(3);
  await expect(problem(page)).toHaveCount(0);
  const { left, reads } = await refuse(request);
  expect(left).toEqual([]);
  const list = reads.filter((read) => read.path === "/v1/campaigns");
  const [first, second] = list;
  expect([first.refused, second.refused]).toEqual([true, false]);
  expect([second.session, second.business]).toEqual([first.session, loadFixtures().businessA.id]);
  expect(second.issued).toBeGreaterThanOrEqual(first.issued);
});

test("a read is repeated only once", async ({ page, request }) => {
  await refuse(request, { paths: ["/v1/campaigns", "/v1/campaigns", "/v1/campaigns"] });
  await page.goto(`${origin}/campaigns`);
  await expect(problem(page)).toBeVisible();
  expect((await refuse(request)).reads).toHaveLength(2);
});

test("a session that is refused for another reason is not renewed", async ({ page, request }) => {
  await refuse(request, { paths: ["/v1/campaigns"], code: "session_invalid" });
  await page.goto(`${origin}/campaigns`);
  await expect(problem(page)).toBeVisible();
  expect((await refuse(request)).reads).toHaveLength(1);
});

test("a fresh session for another business is not used", async ({ page, request, browser }) => {
  const { businessA, businessB } = loadFixtures();
  // The same session in a second window, which then moves on to the other business.
  const second = await browser.newContext({ storageState: await page.context().storageState() });
  try {
    const other = await second.newPage();
    await setupClerkTestingToken({ page: other });
    await page.goto("about:blank");
    await other.goto(`${origin}/desk`);
    await switchTo(other, businessB.id);
    // The second window reads its own campaigns meanwhile, so only the first business is refused.
    await refuse(request, { paths: ["/v1/campaigns"], business: businessA.id });
    // Only the server's answer: in a window, Clerk would move this page on to the other business as well.
    const answer = await page.request.get(`${origin}/campaigns`);
    expect(await answer.text()).toContain("Something went wrong");
    const { reads } = await refuse(request);
    expect(reads.filter((read) => read.business === businessA.id).map((read) => read.refused)).toEqual([true]);
  } finally {
    await second.close();
  }
});
