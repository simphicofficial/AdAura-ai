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

/** A campaign and its newest plan, or null when it cannot be read. */
export async function loadCampaignDetails(id: string) {
  try {
    const client = await getAuthorizedApiClient();
    const [selected, plans] = await Promise.all([
      client.GET("/v1/campaigns/{campaign_id}", { params: { path: { campaign_id: id } } }),
      client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path: { campaign_id: id } } }),
    ]);
    const newest = plans.data?.versions[0];
    const plan = newest
      ? await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { campaign_id: id, version: newest.version } } })
      : null;
    return selected.data ? { campaign: selected.data, plan: plan?.data ?? null } : null;
  } catch {
    return null;
  }
}
