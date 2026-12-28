import "server-only";

import { getAuthorizedApiClient, toFailure } from "@/server/api";

type ApiClient = Awaited<ReturnType<typeof getAuthorizedApiClient>>;

/** The list counts and filters every campaign, so read all its pages (ten at most). */
export async function loadAllCampaigns(client: ApiClient) {
  const campaigns = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const result = await client.GET("/v1/campaigns", { params: { query: { cursor, limit: 50 } } });
    if (!result.data) return { campaigns: null, failure: toFailure(result.response.status, result.error).code, more: false };
    campaigns.push(...result.data.campaigns);
    cursor = result.data.next_cursor ?? undefined;
    if (!cursor) break;
  }
  return { campaigns, failure: null, more: Boolean(cursor) };
}

export type PlanDates = { starts_on: string; ends_on: string; total_minor: number; currency: string };

/** Plans are read for this many campaigns. The list has no dates or budget of its own (docs/agent/CONFLICTS.md). */
const PLANS_READ = 12;

/** The newest plan's dates and budget for the first campaigns that have one. A plan that cannot be read is left out. */
export async function loadPlanDates(client: ApiClient, campaigns: { id: string; stage: string }[]): Promise<Record<string, PlanDates>> {
  const planned = campaigns.filter((each) => !["brief", "planning"].includes(each.stage)).slice(0, PLANS_READ);
  const found = await Promise.all(
    planned.map(async ({ id }): Promise<[string, PlanDates] | null> => {
      try {
        const path = { campaign_id: id };
        const newest = (await client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path } })).data?.versions[0];
        if (!newest) return null;
        const plan = (await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { ...path, version: newest.version } } })).data;
        if (!plan) return null;
        const { starts_on, ends_on, total_minor, budget } = plan.brief;
        return [id, { starts_on, ends_on, total_minor, currency: budget.currency }];
      } catch {
        return null;
      }
    }),
  );
  return Object.fromEntries(found.filter((each) => each !== null));
}
