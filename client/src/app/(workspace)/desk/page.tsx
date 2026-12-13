import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense, type ComponentProps, type ReactNode } from "react";
import { DecisionPanel, PageTitle } from "@/components/app/page";
import { CardSkeleton, StatSkeletons, TableSkeleton } from "@/components/app/skeletons";
import { DateTile, stageFamily, stageStyle, type StageFamily } from "@/components/app/sunny";
import { CountPill, DsCard, DsCardBody, DsCardHead, ListRow } from "@/components/ds/card";
import { StatTile } from "@/components/ds/stat";
import { RowAction } from "@/components/ds/table";
import { ApproveIcon, ArrowIcon, BriefIcon, CheckIcon, HangerIcon, OccasionIcon, PlusIcon, ShieldIcon, SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandChip, SetupCard, SetupOutcome } from "@/features/brand/setup-card";
import { CampaignInspector } from "@/features/campaigns/campaign-inspector";
import { CampaignTable, stageOrder } from "@/features/campaigns/campaign-table";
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
      <Skeleton className="h-48 rounded-2xl" />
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
  const reviewCount = all.filter((c) => c.stage === "plan_review").length;
  // The one thing to do next: a plan waiting for approval first, then a brief waiting for a plan.
  const focus = all.find((c) => c.stage === "plan_review") ?? all.find((c) => c.stage === "brief") ?? null;
  const draftCount = all.filter((c) => c.status === "draft").length;
  const liveCount = all.filter((c) => stageFamily(c.stage) === "live").length;
  const waiting = all.find((c) => c.stage === "plan_review");
  const byStage = Object.fromEntries(stageOrder.map((family) => [family, all.filter((c) => stageFamily(c.stage) === family).length])) as Record<StageFamily, number>;

  return (
    <>
      <SetupOutcome outcome={brandOutcome} />
      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && !brand.data.is_complete && <SetupCard brand={brand.data} />}

      {all.length > 0 && (
        <section aria-label="Overview" className="grid grid-cols-1 items-stretch gap-5 @sm:grid-cols-2 @4xl:grid-cols-4">
          <StatTile icon={HangerIcon} label="Campaigns" value={all.length} foot={`${liveCount} live · ${draftCount} in draft`} />
          <StatTile icon={ApproveIcon} tone="approval" label="Awaiting review" value={reviewCount} foot={waiting ? waiting.name : "Nothing waiting for you"}>
            {waiting && (
              <Button asChild variant="soft" size="sm">
                <Link href={`/campaigns/${waiting.id}/plan`}>
                  Review plan
                  <ArrowIcon className="size-3.5" />
                </Link>
              </Button>
            )}
          </StatTile>
          <StatTile icon={BriefIcon} tone="brief" label="In draft" value={draftCount} foot="Not published yet" />
          <StatTile
            icon={OccasionIcon}
            tone="creative"
            label="Next occasion"
            value={upcoming ? daysLabel(upcoming.days_remaining) : "None soon"}
            foot={upcoming ? `${upcoming.name} · ${formatDay(upcoming.date)}` : `Nothing in the next ${REMINDER_DAYS} days`}
          />
        </section>
      )}

      {/* Top row: the one next step beside the next occasion. The table then gets the full width, so names never squeeze. */}
      {(focus || upcoming) && (
        <div className="grid gap-6 @5xl:grid-cols-[minmax(0,1fr)_23rem]">
          {focus && <NextStepCard campaign={focus} accent={brand.data?.fields.accent_color ?? null} />}
          {upcoming && (
            <div className={focus ? "grid min-w-0" : "grid min-w-0 @5xl:col-start-2"}>
            <DsCard role="region" aria-labelledby="occasion-card-title">
              <DsCardHead
                icon={OccasionIcon}
                tone="creative"
                title="Upcoming occasion"
                titleId="occasion-card-title"
              />
              <DsCardBody className="flex flex-col">
                <div className="flex min-w-0 items-center gap-3.5 rounded-2xl bg-surface-sunken p-3 shadow-[inset_0_0_0_1px_var(--line-soft)]">
                  <DateTile iso={upcoming.date} family="creative" />
                  <div className="min-w-0 text-[0.84rem]">
                    <p className="truncate font-extrabold text-foreground" title={upcoming.name}>
                      {upcoming.name}
                    </p>
                    <p className="truncate text-muted-foreground">
                      {formatDay(upcoming.date)} · <strong className="font-bold text-foreground">{daysLabel(upcoming.days_remaining)}</strong>
                    </p>
                  </div>
                </div>
                <div className="mt-auto flex justify-end pt-3.5">
                  <RowAction href="/occasions" className="-mr-2.5">View calendar</RowAction>
                </div>
              </DsCardBody>
            </DsCard>
            </div>
          )}
        </div>
      )}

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

      <div className="grid gap-6 @5xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="flex min-w-0 flex-col gap-6">{all.length > 0 && <StageBoard campaigns={all} />}</div>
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
    <section aria-labelledby="next-step-title" className="aura-glow bg-aura flex flex-wrap gap-4 rounded-2xl p-3 shadow-hero">
      <div className="grid min-h-[200px] flex-[0_1_260px] grid-cols-[2fr_1fr] grid-rows-2 gap-2" aria-hidden="true">
        <div className={`row-span-2 grid place-items-center rounded-xl ${style.tint} ${style.ink}`}>
          <Icon className="size-16" strokeWidth={1.4} />
        </div>
        <div className="grid place-items-center rounded-xl bg-sun text-foreground">
          <SparkleIcon className="size-7" />
        </div>
        <div className="flex items-end rounded-xl p-2.5 text-[11px] font-extrabold text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.2)]" style={{ background: accent ?? "var(--foreground)" }}>
          {accent ? accent.toUpperCase() : "Your brand"}
        </div>
      </div>
      <div className="flex min-w-0 flex-[999_1_22rem] flex-col justify-center gap-3 px-[18px] py-2.5">
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex h-[26px] items-center gap-2 rounded-full bg-white/15 px-[11px] text-[11.5px] font-extrabold whitespace-nowrap text-white">
            <span className="size-2 rounded-full bg-sun" aria-hidden="true" />
            Your next step
          </span>
          <span className="inline-flex h-[26px] max-w-full items-center truncate rounded-full bg-white/10 px-[11px] text-[11.5px] font-bold whitespace-nowrap text-white">{campaign.product_name}</span>
        </div>
        <h2 id="next-step-title" className="text-[24px] leading-[30px] font-extrabold tracking-[-0.02em] text-white md:text-[28px] md:leading-[34px]">
          {copy.title(campaign.name)}
        </h2>
        <p className="max-w-xl text-sm text-panel-muted">{copy.body}</p>
        <div>
          <Button asChild size="lg" variant="inverse">
            <Link href={href}>
              {copy.action}
              <ArrowIcon className="size-4" />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

const lanes: { family: StageFamily }[] = [{ family: "brief" }, { family: "approval" }, { family: "creative" }, { family: "live" }];

/** Campaigns by step: one card per stage family, each a list of campaigns with their next step. */
function StageBoard({ campaigns }: { campaigns: Summary[] }) {
  return (
    <section aria-labelledby="board-title" className="grid gap-3">
      <h2 id="board-title" className="text-[19px] leading-[26px] font-extrabold tracking-[-0.01em]">
        Campaigns by step
      </h2>
      <div className="grid grid-cols-1 gap-5 @lg:grid-cols-2 @7xl:grid-cols-4">
        {lanes.map(({ family }) => {
          const style = stageStyle(family);
          const items = campaigns.filter((c) => stageFamily(c.stage) === family);
          return (
            <DsCard key={family} aria-labelledby={`lane-${family}`}>
              <DsCardHead icon={style.icon} tone={family} title={style.label} titleId={`lane-${family}`} actions={<CountPill>{items.length}</CountPill>} />
              <DsCardBody className="pt-3 pb-4">
                {items.length === 0 ? (
                  <p className="grid min-h-14 place-items-center rounded-2xl border-2 border-dashed border-line px-4 text-center text-xs font-semibold text-muted-foreground">
                    Nothing here yet
                  </p>
                ) : (
                  <ul>
                    {items.map((c) => {
                      const next = nextStep(c);
                      return (
                        <li key={c.id} className="border-t border-line-soft first:border-t-0">
                          <ListRow
                            className="border-0"
                            title={
                              <Link href={`/campaigns/${c.id}`} className="hover:underline" title={c.name}>
                                {c.name}
                              </Link>
                            }
                            meta={next.href ? <RowAction href={next.href} className="-ml-2.5 h-6">{next.label}</RowAction> : next.label}
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </DsCardBody>
            </DsCard>
          );
        })}
      </div>
    </section>
  );
}
