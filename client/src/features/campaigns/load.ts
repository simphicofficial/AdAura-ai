import "server-only";

import { pictureLinks } from "@/features/creative/load-creative";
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

/** Pictures are signed one by one, so only the first campaigns show their own. */
const PICTURES_SHOWN = 12;

export const loadCampaignPictures = (campaigns: { picture_asset_id: string | null }[]) => pictureLinks(campaigns.slice(0, PICTURES_SHOWN).map((each) => each.picture_asset_id));
