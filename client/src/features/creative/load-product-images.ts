import "server-only";

import { type ApiFailure, getAuthorizedApiClient, toFailure } from "@/server/api";

/** A saved product image. `src` is null when its file was deleted or storage did not answer. */
export type SavedImage = { id: string; src: string | null };
export type SavedImages = { images: SavedImage[]; mainId: string; revision: number; maxImages: number; canEdit: boolean };

/** The campaign's saved images with a view link each (FR-040). The links work for five minutes. */
export async function loadProductImages(campaignId: string): Promise<SavedImages | { failure: ApiFailure }> {
  const unavailable = { failure: { status: 503, code: "api_unavailable", message: "" } };
  try {
    const client = await getAuthorizedApiClient();
    const { data, error, response } = await client.GET("/v1/campaigns/{campaign_id}/creative-input", {
      params: { path: { campaign_id: campaignId } },
    });
    if (!data) return { failure: toFailure(response.status, error) };
    const images = await Promise.all(
      data.images.map(async ({ asset_id }) => {
        const view = await client.GET("/v1/assets/{asset_id}/view", { params: { path: { asset_id } } }).catch(() => null);
        return { id: asset_id, src: view?.data?.url ?? null };
      }),
    );
    return { images, mainId: data.primary_asset_id ?? "", revision: data.revision, maxImages: data.max_images, canEdit: data.can_edit };
  } catch {
    return unavailable;
  }
}
