import "server-only";

import type { FittingsOut, ModelOut, QuoteOut } from "@/features/shared/api-types";
import { type ApiFailure, getAuthorizedApiClient, toFailure } from "@/server/api";

type Client = Awaited<ReturnType<typeof getAuthorizedApiClient>>;
type Read<T> = { data: T; failure?: never } | { data?: never; failure: ApiFailure };

/** One read, with any trouble turned into a failure the page can show. */
export async function read<T>(send: (client: Client) => Promise<{ data?: T; error?: unknown; response: Response }>): Promise<Read<T>> {
  try {
    const { data, error, response } = await send(await getAuthorizedApiClient());
    return data === undefined ? { failure: toFailure(response.status, error) } : { data };
  } catch {
    return { failure: { status: 503, code: "api_unavailable", message: "" } };
  }
}

/** Short-lived links to private pictures, by asset. A picture that cannot be read is left out. */
export async function pictureLinks(assetIds: (string | null | undefined)[]): Promise<Record<string, string>> {
  const ids = [...new Set(assetIds.filter((id): id is string => Boolean(id)))];
  const links = await Promise.all(
    ids.map(async (asset_id) => {
      const view = await read((client) => client.GET("/v1/assets/{asset_id}/view", { params: { path: { asset_id } } }));
      return view.data ? ([[asset_id, view.data.url]] as const) : [];
    }),
  );
  return Object.fromEntries(links.flat());
}

type PaidOperation = "model.generate" | "fitting.generate" | "creative.item_regenerate" | "creative.copy_regenerate" | "creative.item_edit";

/** The price of one paid action now, or null when it cannot be read. Then the action stays closed. */
export async function loadQuote(operation: PaidOperation): Promise<QuoteOut | null> {
  return (await read((client) => client.GET("/v1/billing/quote", { params: { query: { operation } } }))).data ?? null;
}

export const loadFittings = (campaignId: string): Promise<Read<FittingsOut>> =>
  read((client) => client.GET("/v1/campaigns/{campaign_id}/fittings", { params: { path: { campaign_id: campaignId } } }));

/** Pictures are signed one by one, so a long library shows its newest models first. */
export const MODELS_SHOWN = 24;

export type ModelLibrary = { models: ModelOut[]; canEdit: boolean };

export async function loadModels(): Promise<Read<ModelLibrary>> {
  const { data, failure } = await read((client) => client.GET("/v1/models"));
  return data ? { data: { models: data.models, canEdit: data.can_edit } } : { failure };
}
