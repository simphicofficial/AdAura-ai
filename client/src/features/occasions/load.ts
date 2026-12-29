import "server-only";

import { loadAllCampaigns, loadCampaignPictures } from "@/features/campaigns/load";
import { statusLabel } from "@/features/campaigns/stages";
import { getAuthorizedApiClient } from "@/server/api";
import type { Post } from "./calendar-model";

/** Every campaign with a start date, on that date. The calendar still opens when they cannot be read. */
export async function loadCampaignDays(): Promise<Post[]> {
  try {
    const { campaigns } = await loadAllCampaigns(await getAuthorizedApiClient());
    const dated = (campaigns ?? []).filter((each) => each.planned?.starts_on);
    const pictures = await loadCampaignPictures(dated);
    return dated.map((each) => ({
      id: each.id,
      name: each.name,
      product: each.product_name,
      image: pictures[each.picture_asset_id ?? ""],
      date: each.planned!.starts_on!,
      status: each.status === "draft" ? "Planned" : statusLabel(each.status),
    }));
  } catch {
    return [];
  }
}
