import { campaignState } from "@/features/campaigns/stages";
import { OverviewMonth } from "@/features/overview/summary";
import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { PlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandChip, SetupCard, SetupOutcome } from "@/features/brand/setup-card";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { categoryFor } from "@/features/overview/categories";
import { GettingStarted } from "@/features/overview/getting-started";
import { OverviewHero } from "@/features/overview/hero";
import { Inspiration } from "@/features/overview/inspiration";
import { OverviewTools } from "@/features/overview/tools";
import { RoleBadge } from "@/features/identity/role-badge";
import { routeFailure } from "@/features/identity/route-failure";
import { cn } from "@/lib/utils";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Overview" };

type SearchParams = Promise<{ brand?: string }>;

const REMINDER_DAYS = 14;

/**
 * The overview renders its header from /v1/me, then streams the rest behind a skeleton.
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

  const { business, role, capabilities } = me.data;
  const canCreate = capabilities.includes("edit_brand_and_drafts");

  return (
    <div className="@container grid gap-6 *:min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="grid min-w-0 gap-1.5">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase">Marketing workspace</p>
          <div className="desk-heading flex min-w-0 flex-wrap items-center gap-3">
            <PageTitle>
              Welcome to <em className="display-accent">{business.name}.</em>
            </PageTitle>
            <RoleBadge role={role} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Suspense fallback={null}>
            <BrandStatus />
          </Suspense>
          <Link href="/campaigns" className="text-sm font-semibold hover:text-rusty-spice">
            All campaigns
          </Link>
          {canCreate && (
            <Button asChild>
              <Link href="/campaigns/new">
                <PlusIcon />
                Create campaign
              </Link>
            </Button>
          )}
        </div>
      </header>

      <Suspense fallback={<OverviewSkeleton />}>
        <Overview canCreate={canCreate} brandOutcome={params.brand} />
      </Suspense>
    </div>
  );
}

/** One read of each per request, shared by the header chip and the overview, started early by the page. */
const getBrand = cache(async () => (await getAuthorizedApiClient()).GET("/v1/brand"));
const getCampaigns = cache(async () => (await getAuthorizedApiClient()).GET("/v1/campaigns", { params: { query: { limit: 50 } } }));
const getOccasions = cache(async () => (await getAuthorizedApiClient()).GET("/v1/occasions"));

async function BrandStatus() {
  let brand;
  try {
    brand = (await getBrand()).data;
  } catch {
    return null;
  }
  return brand?.is_complete ? <BrandChip brand={brand} /> : null;
}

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

async function Overview({ canCreate, brandOutcome }: { canCreate: boolean; brandOutcome?: string }) {
  let loaded;
  try {
    const [brand, campaigns, occasions] = await Promise.all([getBrand(), getCampaigns(), getOccasions()]);
    loaded = { brand, campaigns, occasions };
  } catch {
    return <WorkspaceProblem code="api_unavailable" />;
  }
  const { brand, campaigns, occasions } = loaded;

  // Unknown when the list cannot be read: the overview must not then describe a new business.
  const everything = campaigns.data?.campaigns;
  const upcoming = occasions.data?.occasions.find(
    (o) => (o.status === "upcoming" || o.status === "today") && o.days_remaining >= 0 && o.days_remaining <= REMINDER_DAYS,
  );
  // The one to pick up: a plan waiting for approval first, then a brief waiting for a plan, then the newest.
  const current = everything?.find((c) => c.stage === "plan_review") ?? everything?.find((c) => c.stage === "brief") ?? everything?.[0] ?? null;
  const states = everything?.map(campaignState);
  const category = categoryFor(brand.data?.fields.fashion_category);

  return (
    <>
      <SetupOutcome outcome={brandOutcome} />
      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && !brand.data.is_complete && <SetupCard brand={brand.data} />}

      {states && (
        <section aria-label="Campaign summary" className="grid gap-2">
          {campaigns.data?.next_cursor && <span className="text-xs text-muted-foreground">Showing the latest {states.length} campaigns</span>}
          <dl className="grid grid-cols-2 gap-y-4 rounded-[20px] bg-card py-5 shadow-card @2xl:grid-cols-4">
            {([["draft", "Drafts"], ["approval", "In review"], ["scheduled", "Scheduled"], ["live", "Live"]] as const).map(([key, label]) => (
              <div key={key} className="grid gap-1 px-5 even:border-l @2xl:not-first:border-l">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{states.filter(s => s === key).length}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {everything && (
        <div className={cn("grid min-w-0 gap-5", occasions.data && "@2xl:grid-cols-[minmax(0,1.85fr)_minmax(16rem,1fr)]")}>
          <div className="@container grid min-w-0">
            <OverviewHero current={current} category={category} canCreate={canCreate} />
          </div>
          {occasions.data && <OverviewMonth today={occasions.data.today} dates={occasions.data.occasions.map(o => o.date)} />}
        </div>
      )}
      <OverviewTools studioHref={!canCreate ? undefined : current?.stage === "creative_input" ? `/campaigns/${current.id}/products` : "/campaigns/new"} upcoming={upcoming} />
      <div className={cn("grid gap-4", everything && "@4xl:grid-cols-[minmax(18rem,2fr)_minmax(0,3fr)]")}>
        {everything && <GettingStarted brandComplete={Boolean(brand.data?.is_complete)} campaigns={everything} canCreate={canCreate} />}
        <div className="@container grid min-w-0">
          <Inspiration initial={category} canCreate={canCreate} />
        </div>
      </div>
      {!campaigns.data && <WorkspaceProblem code={toFailure(campaigns.response.status, campaigns.error).code} />}
    </>
  );
}
