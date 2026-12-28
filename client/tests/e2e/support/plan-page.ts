import type { APIRequestContext, Page } from "@playwright/test";
import { loadFixtures, setupClerkTestingToken, signInTo } from "./identity";

/** What the plan screen's specs share: a campaign waiting for approval, and the parts of its screen. */
export const stubApi = "http://127.0.0.1:8109";
export const origin = "http://localhost:3109";

export const control = (request: APIRequestContext, name: string, data: Record<string, unknown> = {}) =>
  request.post(`${stubApi}/__stub/${name}`, { data });

export const stubState = async (request: APIRequestContext) => (await request.get(`${stubApi}/__stub/campaigns`)).json();

export async function campaignId(request: APIRequestContext, name = "Autumn edit · Emerald"): Promise<string> {
  return (await stubState(request)).campaigns.find((c: { name: string }) => c.name === name).id;
}

/** Fresh sample data. Returns the campaign that waits for plan approval. */
export async function resetPlans(request: APIRequestContext, data: Record<string, unknown> = {}): Promise<string> {
  await control(request, "p2-reset", { brandComplete: true, campaigns: 3, ...data });
  return campaignId(request);
}

export async function openAsOwner(page: Page, request: APIRequestContext): Promise<string> {
  await setupClerkTestingToken({ page });
  await control(request, "ready");
  await control(request, "brand-reset");
  const id = await resetPlans(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
  return id;
}

export const storedPlans = async (request: APIRequestContext, id: string) => (await request.get(`${stubApi}/v1/campaigns/${id}/plans`)).json();
export const decision = (page: Page) => page.getByRole("region", { name: "Plan decision" });
export const dialog = (page: Page) => page.getByRole("dialog");
