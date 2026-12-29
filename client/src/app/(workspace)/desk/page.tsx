import { auth } from "@clerk/nextjs/server";
import { MarketingOverview } from "@/features/overview/marketing-overview";
import { SetupOutcome } from "@/features/brand/setup-card";
import "./overview.css";
import type { Metadata } from "next";
import { cache, Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Overview" };

type SearchParams = Promise<{ brand?: string }>;

const REMINDER_DAYS = 14;

/**
 * Load the authorized workspace before streaming the overview.
 * The campaign list itself is on /campaigns.
 */
export default async function DeskPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;

  // Start every read the desk needs now, so the overview does not wait behind /v1/me.
  void getBrand().catch(() => null);
  void getCampaigns().catch(() => null);
  void getOccasions().catch(() => null);

  let me;
  try {
    me = await getMe();
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Overview</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!me.data) {
    return (
      <>
        <PageTitle className="mb-6">Overview</PageTitle>
        {routeFailure(toFailure(me.response.status, me.error))}
      </>
    );
  }

  const { orgId, userId } = await auth();
  return (
    <>
      <SetupOutcome outcome={params.brand} />
      <Suspense fallback={<OverviewSkeleton />}>
        <Overview
          name={me.data.user.display_name ?? ""}
          canCreate={me.data.capabilities.includes("edit_brand_and_drafts")}
          storageKey={`adaura-setup-v1:${userId}:${orgId}`}
        />
      </Suspense>
    </>
  );
}

/** One read of each per request, started early by the page. */
const getBrand = cache(async () => (await getAuthorizedApiClient()).GET("/v1/brand"));
const getCampaigns = cache(async () => (await getAuthorizedApiClient()).GET("/v1/campaigns", { params: { query: { limit: 50 } } }));
const getOccasions = cache(async () => (await getAuthorizedApiClient()).GET("/v1/occasions"));

function OverviewSkeleton() {
  return (
    <div role="status" aria-live="polite" className="grid gap-6">
      <span className="sr-only">Loading your campaigns…</span>
      <Skeleton className="h-80 rounded-[22px]" />
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-56 rounded-[20px]" />
        <Skeleton className="h-56 rounded-[20px]" />
      </div>
    </div>
  );
}

async function Overview(props: { name: string; canCreate: boolean; storageKey: string }) {
  let loaded;
  try {
    const [brand, campaigns, occasions] = await Promise.all([getBrand(), getCampaigns(), getOccasions()]);
    loaded = { brand, campaigns, occasions };
  } catch {
    return <WorkspaceProblem code="api_unavailable" />;
  }
  const { brand, campaigns, occasions } = loaded;

  if (!campaigns.data) return <WorkspaceProblem code={toFailure(campaigns.response.status, campaigns.error).code} />;
  const fields = brand.data?.fields;
  return (
    <MarketingOverview
      {...props}
      key={props.storageKey}
      brand={fields ? {
        complete: brand.data?.setup_state === "complete",
        name: fields.brand_name, category: fields.fashion_category, market: fields.primary_market,
        audience: fields.target_audience, products: fields.product_description,
      } : null}
      campaigns={campaigns.data.campaigns}
      partial={Boolean(campaigns.data.next_cursor)}
      today={occasions.data?.today}
      occasions={(occasions.data?.occasions ?? []).map(({ date, name }) => ({ date, name }))}
      upcoming={occasions.data?.occasions.find(o =>
        (o.status === "upcoming" || o.status === "today") && o.days_remaining >= 0 && o.days_remaining <= REMINDER_DAYS
      )}
    />
  );
}
