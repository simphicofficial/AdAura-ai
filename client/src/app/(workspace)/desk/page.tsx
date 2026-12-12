import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense, type ComponentProps, type ReactNode } from "react";
import { DecisionPanel, PageTitle } from "@/components/app/page";
import { CardSkeleton, StatSkeletons, TableSkeleton } from "@/components/app/skeletons";
import { SectionCard, StatCard } from "@/components/app/surface";
import { DateTile, stageFamily, stageStyle, type StageFamily } from "@/components/app/sunny";
import { ApproveIcon, ArrowIcon, BriefIcon, CheckIcon, HangerIcon, OccasionIcon, PlusIcon, ShieldIcon, SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandChip, SetupCard, SetupOutcome } from "@/features/brand/setup-card";
import { CampaignInspector } from "@/features/campaigns/campaign-inspector";
import { CampaignTable } from "@/features/campaigns/campaign-table";
import { nextStep, type DeskTab } from "@/features/campaigns/stages";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { RoleBadge, capabilityLabels } from "@/features/identity/role-badge";
import { routeFailure } from "@/features/identity/route-failure";
import { TeamPanel } from "@/features/identity/team-panel";
import { daysLabel, formatDay } from "@/features/shared/format";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign desk" };

type SearchParams = Promise<{
  team_error?: string;
  team_saved?: string;
  brand?: string;
  tab?: string;
  q?: string;
  campaign?: string;
  cursor?: string;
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
    <SectionCard icon={ShieldIcon} tone="sun" title="Your access" titleId="access-title" action={<RoleBadge role={role} />}>
      <ul className="grid gap-1.5 text-sm">
        {capabilities.map((capability) => (
          <li key={capability} className="flex items-start gap-2.5 py-0.5 font-medium">
            <span className="mt-px grid size-[1.125rem] shrink-0 place-items-center rounded-full bg-success-soft text-success" aria-hidden="true">
              <CheckIcon className="size-3" strokeWidth={2.6} />
            </span>
            {capabilityLabels[capability] ?? capability}
          </li>
        ))}
      </ul>
    </SectionCard>
  );

  return (
    <div className="@container grid gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="desk-heading flex min-w-0 flex-wrap items-center gap-3">
          <PageTitle>{business.name}</PageTitle>
          <RoleBadge role={role} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Suspense fallback={null}>
            <BrandStatus />
          </Suspense>
          {canCreate && (
            <Button asChild size="lg">
              <Link href="/campaigns/new">
                <PlusIcon className="size-5" />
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
      <Skeleton className="h-48 rounded-[1.75rem]" />
      <StatSkeletons count={4} />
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
  canCreate,
  brandOutcome,
  rail,
}: {
  rail: ReactNode;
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
    .filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.product_name.toLowerCase().includes(needle));
  // The Drafts tab asks the API for a subset, so an empty answer there means "no matches".
  const noneYet = tab !== "draft" && all.length === 0 && !cursor;
  const upcoming = occasions.data?.occasions.find(
    (o) => (o.status === "upcoming" || o.status === "today") && o.days_remaining >= 0 && o.days_remaining <= REMINDER_DAYS,
  );
  const reviewCount = all.filter((c) => c.stage === "plan_review").length;
  // The one thing to do next: a plan waiting for approval first, then a brief waiting for a plan.
  const focus = all.find((c) => c.stage === "plan_review") ?? all.find((c) => c.stage === "brief") ?? null;
  const draftCount = all.filter((c) => c.status === "draft").length;

  return (
    <>
      <SetupOutcome outcome={brandOutcome} />
      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && !brand.data.is_complete && <SetupCard brand={brand.data} />}

      {all.length > 0 && (
        <section aria-label="Overview" className="grid grid-cols-1 gap-4 @sm:grid-cols-2 @3xl:grid-cols-4">
          <StatCard icon={HangerIcon} label="Campaigns" value={all.length} />
          <StatCard icon={ApproveIcon} tone="approval" label="Awaiting review" value={reviewCount} />
          <StatCard icon={BriefIcon} tone="brief" label="In draft" value={draftCount} />
          <StatCard
            icon={OccasionIcon}
            tone="creative"
            label="Next occasion"
            value={upcoming ? daysLabel(upcoming.days_remaining) : "None soon"}
            hint={upcoming?.name}
          />
        </section>
      )}

      <div className="grid gap-6 @5xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {focus && <NextStepCard campaign={focus} accent={brand.data?.fields.accent_color ?? null} />}
          {campaigns.data ? (
            <CampaignTable
              campaigns={shown}
              noneYet={noneYet}
              tab={tab}
              query={query}
              selected={selectedId}
              canCreate={canCreate}
              nextCursor={campaigns.data.next_cursor}
              className={all.length === 0 ? "flex-1" : undefined}
            />
          ) : (
            <WorkspaceProblem code={toFailure(campaigns.response.status, campaigns.error).code} />
          )}
          {all.length > 0 && <StageBoard campaigns={all} />}
        </div>
        <aside aria-label="Details" className="grid min-w-0 content-start items-start gap-6 @2xl:@max-5xl:grid-cols-2">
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
          {upcoming && (
            <SectionCard icon={OccasionIcon} tone="creative" title="Upcoming occasion" titleId="occasion-card-title">
              <div className="grid gap-4">
                <div className="flex items-center gap-3">
                  <DateTile iso={upcoming.date} family="creative" />
                  <div className="min-w-0 text-sm">
                    <p className="font-bold text-foreground">{upcoming.name}</p>
                    <p className="text-muted-foreground">
                      {formatDay(upcoming.date)} · <strong className="font-bold text-foreground">{daysLabel(upcoming.days_remaining)}</strong>
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" className="w-full">
                  <Link href="/occasions">
                    <OccasionIcon />
                    View calendar
                  </Link>
                </Button>
              </div>
            </SectionCard>
          )}
          {rail}
        </aside>
      </div>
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

type Summary = { id: string; name: string; product_name: string; stage: string; status: string };

const focusCopy: Record<string, { title: (name: string) => string; body: string; action: string }> = {
  plan_review: {
    title: (name) => `Approve the plan for ${name}`,
    body: "Approving spends nothing.",
    action: "Open the plan",
  },
  brief: {
    title: (name) => `Ask AdAura to plan ${name}`,
    body: "Add a budget and start date to get a plan.",
    action: "Open the brief",
  },
};

/** The single next thing to do, as a large card with a stage-coloured mood tile. */
function NextStepCard({ campaign, accent }: { campaign: Summary; accent: string | null }) {
  const copy = focusCopy[campaign.stage] ?? focusCopy.brief;
  const family = stageFamily(campaign.stage);
  const style = stageStyle(family);
  const Icon = style.icon;
  const href = nextStep(campaign).href ?? `/campaigns/${campaign.id}`;
  return (
    <section aria-labelledby="next-step-title" className="aura-glow bg-aura flex flex-wrap rounded-[1.75rem] shadow-[0_24px_48px_-28px_rgb(90_53_240/0.7)]">
      <div className="grid min-h-44 flex-[1_1_16rem] grid-cols-[2fr_1fr] grid-rows-2 gap-1.5 p-2.5" aria-hidden="true">
        <div className={`row-span-2 grid place-items-center rounded-[1.25rem] ${style.tint} ${style.ink}`}>
          <Icon className="size-16" strokeWidth={1.4} />
        </div>
        <div className="grid place-items-center rounded-[1.25rem] bg-sun text-foreground">
          <SparkleIcon className="size-7" />
        </div>
        <div className="flex items-end rounded-[1.25rem] p-3 text-xs font-bold text-white ring-1 ring-white/20" style={{ background: accent ?? "var(--foreground)" }}>
          {accent ? accent.toUpperCase() : "Your brand"}
        </div>
      </div>
      <div className="flex flex-[999_1_22rem] flex-col justify-center gap-3 p-6 md:px-8">
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex h-7 items-center gap-2 rounded-full bg-white/15 px-3 text-xs font-extrabold text-white">
            <span className="size-2 rounded-full bg-sun shadow-[0_0_0_4px_rgb(255_215_106/0.3)]" aria-hidden="true" />
            Your next step
          </span>
          <span className="inline-flex h-7 items-center rounded-full bg-white/10 px-3 text-xs font-bold text-white/85">{campaign.product_name}</span>
        </div>
        <h2 id="next-step-title" className="text-2xl leading-tight font-extrabold text-white md:text-[1.75rem]">
          {copy.title(campaign.name)}
        </h2>
        <p className="max-w-xl text-[0.95rem] leading-relaxed text-white/80">{copy.body}</p>
        <div>
          <Button asChild size="lg" variant="inverse">
            <Link href={href}>
              {copy.action}
              <ArrowIcon className="size-[1.1rem]" />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

const lanes: { family: StageFamily }[] = [{ family: "brief" }, { family: "approval" }, { family: "creative" }, { family: "live" }];

/** Campaigns by step: one pastel column per stage family. Cards move right as campaigns advance. */
function StageBoard({ campaigns }: { campaigns: Summary[] }) {
  return (
    <section aria-labelledby="board-title">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="board-title" className="text-[1.1875rem] font-extrabold">
          Campaigns by step
        </h2>
      </div>
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @7xl:grid-cols-4">
        {lanes.map(({ family }) => {
          const style = stageStyle(family);
          const Icon = style.icon;
          const items = campaigns.filter((c) => stageFamily(c.stage) === family);
          return (
            <div key={family} className={`flex min-h-48 min-w-0 flex-col gap-2.5 rounded-[1.5rem] border border-foreground/[0.06] p-3 ${style.tint}`}>
              <div className="flex items-center gap-2 px-1.5 pt-1">
                <Icon className={`size-[1.1rem] ${style.ink}`} />
                <h3 className="flex-1 text-[0.95rem] font-extrabold">{style.label}</h3>
                <span className="grid h-6 min-w-6 place-items-center rounded-full bg-card px-1.5 text-xs font-bold">{items.length}</span>
              </div>
              {items.length === 0 ? (
                <p className="mt-1 grid flex-1 place-items-center rounded-2xl border-2 border-dashed border-foreground/15 p-4 text-center text-xs font-medium text-foreground/60">
                  Nothing here yet
                </p>
              ) : (
                <ul className="grid gap-2">
                  {items.map((c) => {
                    const next = nextStep(c);
                    return (
                      <li key={c.id}>
                        <Link
                          href={`/campaigns/${c.id}`}
                          className="block rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs transition-all hover:-translate-y-0.5 hover:shadow-card"
                        >
                          <span className="block font-bold text-foreground">{c.name}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{c.product_name}</span>
                          <span className={`mt-2 flex items-center gap-1 text-xs font-bold ${style.ink}`}>
                            Next: {next.label.toLowerCase()}
                            <ArrowIcon className="size-3.5" />
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
