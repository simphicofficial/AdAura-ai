import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { CardSkeleton, TableSkeleton } from "@/components/app/skeletons";
import { PlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { CampaignDetailsSheet } from "@/features/campaigns/campaign-details-sheet";
import { CampaignInspector } from "@/features/campaigns/campaign-inspector";
import { CampaignList } from "@/features/campaigns/campaign-list";
import { loadAllCampaigns, loadCampaignDetails } from "@/features/campaigns/load";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { categoryFor } from "@/features/overview/categories";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaigns" };

type SearchParams = Promise<{ campaign?: string }>;

export default async function CampaignsPage({ searchParams }: { searchParams: SearchParams }) {
  const { campaign } = await searchParams;
  const selected = campaign && /^[0-9a-f-]{36}$/i.test(campaign) ? campaign : undefined;

  let me, loaded, brand;
  try {
    const client = await getAuthorizedApiClient();
    [me, loaded, brand] = await Promise.all([getMe(), loadAllCampaigns(client), client.GET("/v1/brand")]);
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
    <div className="grid gap-5 *:min-w-0">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1.5">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase">Marketing workspace</p>
          <PageTitle>
            Your <em className="display-accent">campaigns.</em>
          </PageTitle>
        </div>
        {canCreate && (
          <Button asChild>
            <Link href="/campaigns/new">
              <PlusIcon />
              New campaign
            </Link>
          </Button>
        )}
      </header>

      {loaded.campaigns ? (
        <>
          <Suspense fallback={<TableSkeleton />}>
            <CampaignList campaigns={loaded.campaigns} canCreate={canCreate} category={categoryFor(brand.data?.fields.fashion_category)} />
          </Suspense>
          {loaded.more && <p className="text-sm text-muted-foreground">Showing the newest {loaded.campaigns.length} campaigns.</p>}
        </>
      ) : (
        <WorkspaceProblem code={loaded.failure} />
      )}

      {selected && (
        <CampaignDetailsSheet key={selected} campaignId={selected}>
          <Suspense fallback={<CardSkeleton lines={7} className="bg-panel" />}>
            <Details id={selected} />
          </Suspense>
        </CampaignDetailsSheet>
      )}
    </div>
  );
}

async function Details({ id }: { id: string }) {
  const found = await loadCampaignDetails(id);
  if (found) return <CampaignInspector campaign={found.campaign} plan={found.plan} />;
  return <p className="p-3 text-sm text-muted-foreground">Campaign not found. It may belong to another business or have been removed.</p>;
}
