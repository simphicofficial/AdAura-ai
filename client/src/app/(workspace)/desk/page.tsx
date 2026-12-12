import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ComponentProps } from "react";
import { DecisionPanel, Eyebrow, PageTitle } from "@/components/app/page";
import { CardSkeleton, StatSkeletons, TableSkeleton } from "@/components/app/skeletons";
import { AutoGrid, SectionCard, StatCard } from "@/components/app/surface";
import { DateTile, StageChip, stageFamily, stageStyle, type StageFamily } from "@/components/app/sunny";
import { ApproveIcon, ArrowIcon, BriefIcon, CheckIcon, HangerIcon, OccasionIcon, PlusIcon, ShieldIcon, SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SetupCard } from "@/features/brand/setup-card";
import { CampaignInspector } from "@/features/campaigns/campaign-inspector";
import { CampaignTable } from "@/features/campaigns/campaign-table";
import { nextStep, type DeskTab } from "@/features/campaigns/stages";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { RoleBadge, capabilityLabels } from "@/features/identity/role-badge";
import { routeFailure } from "@/features/identity/route-failure";
import { TeamPanel } from "@/features/identity/team-panel";
import { daysLabel, formatDay } from "@/features/shared/format";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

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

  let me;
  try {
    const client = await getAuthorizedApiClient();
    me = await client.GET("/v1/me");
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

  const { business, user, role, capabilities } = me.data;
  const canCreate = capabilities.includes("edit_brand_and_drafts");

  return (
    <div className="@container grid gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <Eyebrow>Signed in as {user.display_name ?? user.email ?? "team member"}</Eyebrow>
          <div className="desk-heading flex flex-wrap items-center gap-3">
            <PageTitle>{business.name}</PageTitle>
            <RoleBadge role={role} />
          </div>
        </div>
        {canCreate && (
          <Button asChild size="lg">
            <Link href="/campaigns/new">
              <PlusIcon className="size-5" />
              Create campaign
            </Link>
          </Button>
        )}
      </header>

      <Suspense fallback={<OverviewSkeleton />}>
        <Overview
          tab={tab}
          query={query}
          cursor={params.cursor}
          selectedId={selectedId}
          canCreate={canCreate}
          brandOutcome={params.brand}
        />
      </Suspense>

      <AutoGrid min="22rem" fit className="items-start gap-6">
        <SectionCard icon={ShieldIcon} tone="sun" title="What you can do here" titleId="access-title" description={`Your ${role} access in ${business.name}`}>
          <ul className="grid gap-2 text-sm [grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr))]">
            {capabilities.map((capability) => (
              <li key={capability} className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/60 px-3 py-2.5 font-medium">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-success-soft text-success">
                  <CheckIcon className="size-3.5" strokeWidth={2.4} />
                </span>
                {capabilityLabels[capability] ?? capability}
              </li>
            ))}
          </ul>
        </SectionCard>
        <Suspense fallback={<CardSkeleton lines={5} />}>
          <Team canManage={capabilities.includes("manage_team_accounts_billing")} error={params.team_error} saved={params.team_saved === "1"} />
        </Suspense>
      </AutoGrid>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div role="status" aria-live="polite" className="grid gap-6">
      <span className="sr-only">Loading your campaigns…</span>
      <Skeleton className="h-48 rounded-[1.75rem]" />
      <StatSkeletons count={4} />
      <div className="grid gap-6 @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        <TableSkeleton rows={5} />
        <CardSkeleton lines={6} />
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
}: {
  tab: DeskTab;
  query: string;
  cursor?: string;
  selectedId?: string;
  canCreate: boolean;
  brandOutcome?: string;
}) {
  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [brand, campaigns, occasions] = await Promise.all([
      client.GET("/v1/brand"),
      client.GET("/v1/campaigns", { params: { query: { status: tab === "draft" ? "draft" : undefined, cursor, limit: 50 } } }),
      client.GET("/v1/occasions"),
    ]);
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
      {focus && <NextStepCard campaign={focus} accent={brand.data?.fields.accent_color ?? null} />}

      {all.length > 0 && (
        <AutoGrid as="section" min="14rem" aria-label="Overview">
          <StatCard icon={HangerIcon} label="Campaigns" value={all.length} hint="In this business" />
          <StatCard icon={ApproveIcon} tone="approval" label="Awaiting your review" value={reviewCount} hint="Plans ready to approve" />
          <StatCard icon={BriefIcon} tone="brief" label="In draft" value={draftCount} hint="Not yet published" />
          <StatCard
            icon={OccasionIcon}
            tone="creative"
            label="Next occasion"
            value={upcoming ? daysLabel(upcoming.days_remaining) : "None soon"}
            hint={upcoming ? upcoming.name : `Within ${REMINDER_DAYS} days`}
          />
        </AutoGrid>
      )}

      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && <SetupCard brand={brand.data} outcome={brandOutcome} />}

      <div className="grid items-start gap-6 @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        {campaigns.data ? (
          <CampaignTable
            campaigns={shown}
            noneYet={noneYet}
            tab={tab}
            query={query}
            selected={selectedId}
            canCreate={canCreate}
            nextCursor={campaigns.data.next_cursor}
          />
        ) : (
          <WorkspaceProblem code={toFailure(campaigns.response.status, campaigns.error).code} />
        )}
        <div className="grid min-w-0 gap-6 @3xl:max-@5xl:grid-cols-2">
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
                <p className="text-sm text-panel-muted">Select a campaign to see its configuration, plan budget and history.</p>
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
        </div>
      </div>

      {all.length > 0 && <StageBoard campaigns={all} />}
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
    body: "AdAura has drafted a plan. Read it, change what you like, and approve it. Approving spends nothing.",
    action: "Open the plan",
  },
  brief: {
    title: (name) => `Ask AdAura to plan ${name}`,
    body: "The brief is ready. Add a budget and a start date and AdAura drafts the audience, timing and budget split.",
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
    <section aria-labelledby="next-step-title" className="flex flex-wrap overflow-hidden rounded-[1.75rem] border border-border bg-card shadow-card">
      <div className="grid min-h-44 flex-[1_1_16rem] grid-cols-[2fr_1fr] grid-rows-2 gap-1.5 p-2.5" aria-hidden="true">
        <div className={`row-span-2 grid place-items-center rounded-[1.25rem] ${style.tint} ${style.ink}`}>
          <Icon className="size-16" strokeWidth={1.4} />
        </div>
        <div className="grid place-items-center rounded-[1.25rem] bg-sun">
          <SparkleIcon className="size-7" />
        </div>
        <div className="flex items-end rounded-[1.25rem] p-3 text-xs font-bold text-white" style={{ background: accent ?? "var(--foreground)" }}>
          {accent ? accent.toUpperCase() : "Your brand"}
        </div>
      </div>
      <div className="flex flex-[999_1_22rem] flex-col justify-center gap-3 p-6 md:px-8">
        <div className="flex flex-wrap gap-2">
          <StageChip family={family}>Your next step</StageChip>
          <span className="inline-flex h-7 items-center rounded-full bg-muted px-3 text-xs font-bold">{campaign.product_name}</span>
        </div>
        <h2 id="next-step-title" className="text-2xl leading-tight font-extrabold md:text-[1.75rem]">
          {copy.title(campaign.name)}
        </h2>
        <p className="max-w-xl text-[0.95rem] leading-relaxed text-muted-foreground">{copy.body}</p>
        <div>
          <Button asChild size="lg">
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

const lanes: { family: StageFamily; hint: string }[] = [
  { family: "brief", hint: "AdAura drafts, you approve" },
  { family: "approval", hint: "Waiting on an Owner or Editor" },
  { family: "creative", hint: "Photos and ads come next" },
  { family: "live", hint: "Running ads appear here" },
];

/** Campaigns by step: one pastel column per stage family. Cards move right as campaigns advance. */
function StageBoard({ campaigns }: { campaigns: Summary[] }) {
  return (
    <section aria-labelledby="board-title">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="board-title" className="text-[1.1875rem] font-extrabold">
          Campaigns by step
        </h2>
        <p className="text-sm text-muted-foreground">Cards move right as you approve.</p>
      </div>
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr))]">
        {lanes.map(({ family, hint }) => {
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
              <p className="px-1.5 text-xs text-foreground/70">{hint}</p>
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
