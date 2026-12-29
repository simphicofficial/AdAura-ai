import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { TableSkeleton } from "@/components/app/skeletons";
import { CampaignDetailsSheet } from "@/features/campaigns/campaign-details-sheet";
import { CampaignList } from "@/features/campaigns/campaign-list";
import { loadAllCampaigns, loadCampaignPictures } from "@/features/campaigns/load";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { categoryFor } from "@/features/overview/categories";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage() {
  let me, loaded, brand, pictures;
  try {
    const client = await getAuthorizedApiClient();
    [me, loaded, brand] = await Promise.all([getMe(), loadAllCampaigns(client), client.GET("/v1/brand")]);
    // Not awaited: the rows show first and their pictures follow.
    pictures = loadCampaignPictures(loaded.campaigns ?? []);
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Campaigns</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!me.data) {
    return (
      <>
        <PageTitle className="mb-6">Campaigns</PageTitle>
        {routeFailure(toFailure(me.response.status, me.error))}
      </>
    );
  }
  const canCreate = me.data.capabilities.includes("edit_brand_and_drafts");

  return (
    <div className="cm">
      <header>
        <div>
          <small>Marketing workspace</small>
          <h1>
            Your <em>campaigns.</em>
          </h1>
        </div>
        {canCreate && (
          <Link href="/campaigns/new" className="cm-primary">
            <span aria-hidden="true">＋</span>New campaign
          </Link>
        )}
      </header>

      {loaded.campaigns ? (
        <>
          <Suspense fallback={<TableSkeleton />}>
            <CampaignList campaigns={loaded.campaigns} canCreate={canCreate} category={categoryFor(brand.data?.fields.fashion_category)} pictures={pictures} />
          </Suspense>
          {loaded.more && <p className="text-sm text-muted-foreground">Showing the newest {loaded.campaigns.length} campaigns.</p>}
        </>
      ) : (
        <WorkspaceProblem code={loaded.failure} />
      )}

      <Suspense fallback={null}>
        <CampaignDetailsSheet />
      </Suspense>
    </div>
  );
}
