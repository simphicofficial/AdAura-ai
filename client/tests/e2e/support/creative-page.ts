import type { APIRequestContext, Page } from "@playwright/test";
import { loadFixtures, setupClerkTestingToken, signInTo } from "./identity";
import { campaignId, control, origin, resetPlans, stubApi } from "./plan-page";

/** What the photo and ad specs share: a campaign whose plan is approved, filled up to a step. */
export type Seed = "photos" | "model" | "fitting" | "fitted";

export const creative = (request: APIRequestContext, data: Record<string, unknown>) => control(request, "creative", data);
export const creativeState = async (request: APIRequestContext) => (await request.get(`${stubApi}/__stub/creative`)).json();
export const sentKeys = async (request: APIRequestContext): Promise<string[]> => (await (await request.get(`${stubApi}/__stub/keys`)).json()).keys;

/** Fresh data for one role. Returns the campaign's id. */
export async function seedCreative(request: APIRequestContext, seed?: Seed, data: Record<string, unknown> = {}): Promise<string> {
  await resetPlans(request, data);
  const id = await campaignId(request, "Winter textures");
  if (seed) await creative(request, { seed, campaignId: id });
  return id;
}

export async function signInAsOwner(page: Page, request: APIRequestContext) {
  await setupClerkTestingToken({ page });
  await control(request, "ready");
  await control(request, "brand-reset");
  await resetPlans(request);
  const { owner, businessA } = loadFixtures();
  await signInTo(page, owner.email, businessA.id, origin);
}
