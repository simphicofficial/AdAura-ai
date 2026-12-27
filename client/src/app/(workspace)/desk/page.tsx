import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense, type ComponentProps, type ReactNode } from "react";
import { DecisionPanel, PageTitle } from "@/components/app/page";
import { CardSkeleton, TableSkeleton } from "@/components/app/skeletons";
import { stageFamily, type StageFamily } from "@/components/app/sunny";
import { DsCard, DsCardBody, DsCardHead } from "@/components/ds/card";
import { CheckIcon, PlusIcon, ShieldIcon, SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandChip, SetupCard, SetupOutcome } from "@/features/brand/setup-card";
import { CampaignInspector } from "@/features/campaigns/campaign-inspector";
import { CampaignTable, stageOrder } from "@/features/campaigns/campaign-table";
import { type DeskTab } from "@/features/campaigns/stages";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { categoryFor } from "@/features/overview/categories";
import { GettingStarted } from "@/features/overview/getting-started";
import { OverviewHero } from "@/features/overview/hero";
import { Inspiration } from "@/features/overview/inspiration";
import { OverviewTools } from "@/features/overview/tools";
import { RoleBadge, capabilityLabels } from "@/features/identity/role-badge";
import { routeFailure } from "@/features/identity/route-failure";
import { TeamPanel } from "@/features/identity/team-panel";
import { cn } from "@/lib/utils";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Overview" };

type SearchParams = Promise<{
  team_error?: string;
  team_saved?: string;
  brand?: string;
  tab?: string;
  q?: string;
  campaign?: string;
  cursor?: string;
  stage?: string;
}>;

const REMINDER_DAYS = 14;

/**
 * The desk renders its header from /v1/me, then streams each block behind its own skeleton:
 * the campaign overview, the selected campaign's details and the team. A slow block never holds up the rest.
 */
export default async function DeskPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tab: DeskTab = params.tab === "review" || params.tab === "draft" ? params.tab : "all";
  const query = (params.q ?? "").trim().slice(0, 120);
  const stage = stageOrder.find((family) => family === params.stage);
  const selectedId = params.campaign && /^[0-9a-f-]{36}$/i.test(params.campaign) ? params.campaign : undefined;

  // Start every read the desk needs now, so the overview does not wait behind /v1/me.
  void getBrand().catch(() => null);
  void getCampaigns(tab, params.cursor).catch(() => null);
  void getOccasions().catch(() => null);

  let me;
  try {
    me = await getMe();
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Campaign desk</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!me.data) {
    return (
      <>
        <PageTitle className="mb-6">Campaign desk</PageTitle>
        {routeFailure(toFailure(me.response.status, me.error))}
      </>
    );
  }

  const { business, role, capabilities } = me.data;
  const canCreate = capabilities.includes("edit_brand_and_drafts");

  const access = (
    <DsCard role="region" aria-labelledby="access-title">
      <DsCardHead icon={ShieldIcon} tone="sun" title="Your access" titleId="access-title" actions={<RoleBadge role={role} />} />
      <DsCardBody className="pt-3 pb-4">
        <ul>
          {capabilities.map((capability) => {
            const text = capabilityLabels[capability] ?? capability;
            return (
              <li key={capability} className="flex min-h-10 min-w-0 items-center gap-2.5 border-t border-line-soft text-[0.84rem] font-semibold first:border-t-0" title={text}>
                <span className="grid size-[1.125rem] shrink-0 place-items-center rounded-full bg-success-soft text-success" aria-hidden="true">
                  <CheckIcon className="size-3" strokeWidth={2.6} />
                </span>
                <span className="min-w-0 truncate">{text}</span>
              </li>
            );
          })}
        </ul>
      </DsCardBody>
    </DsCard>
  );

  return (
    <div className="@container grid gap-6 *:min-w-0">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid min-w-0 gap-1.5">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase">Workspace overview</p>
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
        <Overview
          tab={tab}
          query={query}
          cursor={params.cursor}
          selectedId={selectedId}
          stage={stage}
          canCreate={canCreate}
          brandOutcome={params.brand}
          rail={
            <>
              <Suspense fallback={<CardSkeleton lines={4} />}>
                <Team canManage={capabilities.includes("manage_team_accounts_billing")} error={params.team_error} saved={params.team_saved === "1"} />
              </Suspense>
              {access}
            </>
          }
        />
      </Suspense>
    </div>
  );
}

/** One read of each per request, shared by the header chip and the overview, started early by the page. */
const getBrand = cache(async () => (await getAuthorizedApiClient()).GET("/v1/brand"));
const getCampaigns = cache(async (tab: DeskTab, cursor?: string) =>
  (await getAuthorizedApiClient()).GET("/v1/campaigns", { params: { query: { status: tab === "draft" ? "draft" : undefined, cursor, limit: 50 } } }),
);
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
      <div className="grid gap-6 @5xl:grid-cols-[minmax(0,1fr)_23rem]">
        <TableSkeleton rows={5} />
        <div className="grid content-start gap-6">
          <CardSkeleton lines={4} />
          <CardSkeleton lines={4} />
        </div>
      </div>
    </div>
  );
}

async function Overview({
  tab,
  query,
  cursor,
  selectedId,
  stage,
  canCreate,
  brandOutcome,
  rail,
}: {
  rail: ReactNode;
  stage?: StageFamily;
  tab: DeskTab;
  query: string;
  cursor?: string;
  selectedId?: string;
  canCreate: boolean;
  brandOutcome?: string;
}) {
  let loaded;
  try {
    const [brand, campaigns, occasions] = await Promise.all([getBrand(), getCampaigns(tab, cursor), getOccasions()]);
    loaded = { brand, campaigns, occasions };
  } catch {
    return <WorkspaceProblem code="api_unavailable" />;
  }
  const { brand, campaigns, occasions } = loaded;

  const all = campaigns.data?.campaigns ?? [];
  const needle = query.toLowerCase();
  const shown = all
    .filter((c) => tab !== "review" || c.stage === "plan_review")
    .filter((c) => !stage || stageFamily(c.stage) === stage)
    .filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.product_name.toLowerCase().includes(needle));
  // The Drafts tab asks the API for a subset, so an empty answer there means "no matches".
  const noneYet = tab !== "draft" && all.length === 0 && !cursor;
  const upcoming = occasions.data?.occasions.find(
    (o) => (o.status === "upcoming" || o.status === "today") && o.days_remaining >= 0 && o.days_remaining <= REMINDER_DAYS,
  );
  // The overview describes every campaign, whichever table tab is open.
  // Unknown when the list cannot be read: the overview must not then describe a new business.
  const everything = (tab === "draft" || cursor ? await getCampaigns("all") : campaigns).data?.campaigns;
  // The one to pick up: a plan waiting for approval first, then a brief waiting for a plan, then the newest.
  const current = everything?.find((c) => c.stage === "plan_review") ?? everything?.find((c) => c.stage === "brief") ?? everything?.[0] ?? null;
  const category = categoryFor(brand.data?.fields.fashion_category);
  const reviewCount = all.filter((c) => c.stage === "plan_review").length;
  const byStage = Object.fromEntries(stageOrder.map((family) => [family, all.filter((c) => stageFamily(c.stage) === family).length])) as Record<StageFamily, number>;

  return (
    <>
      <SetupOutcome outcome={brandOutcome} />
      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && !brand.data.is_complete && <SetupCard brand={brand.data} />}

      {everything && <OverviewHero current={current} category={category} canCreate={canCreate} />}
      <OverviewTools studioHref={!canCreate ? undefined : current?.stage === "creative_input" ? `/campaigns/${current.id}/products` : "/campaigns/new"} upcoming={upcoming} />
      <div className={cn("grid gap-4", everything && "@4xl:grid-cols-[minmax(18rem,2fr)_minmax(0,3fr)]")}>
        {everything && <GettingStarted brandComplete={Boolean(brand.data?.is_complete)} campaigns={everything} canCreate={canCreate} />}
        <div className="@container grid min-w-0">
          <Inspiration initial={category} canCreate={canCreate} />
        </div>
      </div>

      <div id="campaigns" className="min-w-0 scroll-mt-6">
      {campaigns.data ? (
        <CampaignTable
          campaigns={shown}
          noneYet={noneYet}
          tab={tab}
          query={query}
          stage={stage}
          selected={selectedId}
          canCreate={canCreate}
          counts={{ total: all.length, review: reviewCount, byStage }}
          nextCursor={campaigns.data.next_cursor}
        />
      ) : (
        <WorkspaceProblem code={toFailure(campaigns.response.status, campaigns.error).code} />
      )}
      </div>

      <aside aria-label="Details" className="grid min-w-0 items-start gap-6 @2xl:grid-cols-2 @5xl:grid-cols-3">
          {selectedId ? (
            <Suspense key={selectedId} fallback={<CardSkeleton lines={7} className="bg-panel" />}>
              <Inspector id={selectedId} />
            </Suspense>
          ) : (
            all.length > 0 && (
              <DecisionPanel aria-labelledby="inspector-empty">
                <span className="grid size-10 place-items-center rounded-xl bg-sun text-foreground" aria-hidden="true">
                  <SparkleIcon className="size-5" />
                </span>
                <h2 id="inspector-empty" className="text-lg font-extrabold">
                  Campaign details
                </h2>
                <p className="text-sm text-panel-muted">Select a campaign.</p>
              </DecisionPanel>
            )
          )}
          {rail}
      </aside>
    </>
  );
}

async function Inspector({ id }: { id: string }) {
  let found: ComponentProps<typeof CampaignInspector> | null = null;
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
    if (selected.data) found = { campaign: selected.data, plan: plan?.data ?? null };
  } catch {
    // Fall through to the not-found panel: the rest of the desk stays usable.
  }
  if (found) return <CampaignInspector campaign={found.campaign} plan={found.plan} />;
  return (
    <DecisionPanel aria-labelledby="inspector-missing">
      <h2 id="inspector-missing" className="text-lg font-semibold">
        Campaign not found
      </h2>
      <p className="text-sm text-panel-muted">It may belong to another business or have been removed.</p>
    </DecisionPanel>
  );
}

async function Team({ canManage, error, saved }: { canManage: boolean; error?: string; saved: boolean }) {
  let team;
  try {
    const client = await getAuthorizedApiClient();
    team = await client.GET("/v1/members");
  } catch {
    return <WorkspaceProblem code="api_unavailable" />;
  }
  if (!team.data) return <WorkspaceProblem code={toFailure(team.response.status, team.error).code} />;
  return <TeamPanel members={team.data.members} canManage={canManage} error={error} saved={saved} />;
}
