import type { ReactNode } from "react";
import { PageTitle } from "@/components/app/page";
import { NotFound } from "@/features/campaigns/not-found";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import type { CampaignDetail } from "@/features/shared/api-types";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads the campaign for a campaign sub-page through the existing campaign route, so the header,
 * step thread and presentation mode are real.
 */
export async function loadCampaign(
  id: string,
  title: string,
): Promise<{ campaign: CampaignDetail; fallback?: never } | { campaign?: never; fallback: ReactNode }> {
  if (!UUID.test(id)) return { fallback: <NotFound /> };
  try {
    const client = await getAuthorizedApiClient();
    const response = await client.GET("/v1/campaigns/{campaign_id}", { params: { path: { campaign_id: id } } });
    if (response.response.status === 404) return { fallback: <NotFound /> };
    if (!response.data) {
      return {
        fallback: (
          <>
            <PageTitle className="mb-6">{title}</PageTitle>
            {routeFailure(toFailure(response.response.status, response.error))}
          </>
        ),
      };
    }
    return { campaign: response.data };
  } catch {
    return {
      fallback: (
        <>
          <PageTitle className="mb-6">{title}</PageTitle>
          <WorkspaceProblem code="api_unavailable" />
        </>
      ),
    };
  }
}

/** True when the brief shows the product on a model, so the model and fitting steps apply. */
export const onModel = (campaign: CampaignDetail) => campaign.presentation_mode === "on_model";

/** Content can change until the campaign is submitted. The API refuses it afterwards (`content_locked`). */
export const contentEditable = (campaign: CampaignDetail) => campaign.can_edit && ["draft", "review"].includes(campaign.status);

/** The photos and ads steps open once the plan is approved, also from a direct link (FR-031). */
export const planApproved = (campaign: CampaignDetail) => !["brief", "planning", "plan_review"].includes(campaign.stage);

/** Ads were already asked for, so a change to their photos or fitting sets them aside. */
export const hasAds = (campaign: CampaignDetail) => ["generating", "content_review", "content_approved"].includes(campaign.stage);
