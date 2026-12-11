import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DecisionPanel, Eyebrow, PageTitle, SectionTitle } from "@/components/app/page";
import { DateTile, IconTile, StageChip, stageFamily, stageStyle, type StageFamily } from "@/components/app/sunny";
import { ApproveIcon, ArrowIcon, BriefIcon, CheckIcon, HangerIcon, OccasionIcon, PlusIcon, ShieldIcon, SparkleIcon, type AppIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

export default async function DeskPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tab: DeskTab = params.tab === "review" || params.tab === "draft" ? params.tab : "all";
  const query = (params.q ?? "").trim().slice(0, 120);
  const selectedId = params.campaign && /^[0-9a-f-]{36}$/i.test(params.campaign) ? params.campaign : undefined;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, team, brand, campaigns, occasions, selected, plans] = await Promise.all([
      client.GET("/v1/me"),
      client.GET("/v1/members"),
      client.GET("/v1/brand"),
      client.GET("/v1/campaigns", {
        params: { query: { status: tab === "draft" ? "draft" : undefined, cursor: params.cursor, limit: 50 } },
      }),
      client.GET("/v1/occasions"),
      selectedId ? client.GET("/v1/campaigns/{campaign_id}", { params: { path: { campaign_id: selectedId } } }) : null,
      selectedId ? client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path: { campaign_id: selectedId } } }) : null,
    ]);
    const newest = plans?.data?.versions[0];
    const plan = newest && selectedId
      ? await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", {
          params: { path: { campaign_id: selectedId, version: newest.version } },
        })
      : null;
    loaded = { me, team, brand, campaigns, occasions, selected, plan };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Campaign desk</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, team, brand, campaigns, occasions, selected, plan } = loaded;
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
  const all = campaigns.data?.campaigns ?? [];
  const needle = query.toLowerCase();
  const shown = all
    .filter((c) => tab !== "review" || c.stage === "plan_review")
    .filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.product_name.toLowerCase().includes(needle));
  // The Drafts tab asks the API for a subset, so an empty answer there means "no matches".
  const noneYet = tab !== "draft" && all.length === 0 && !params.cursor;
  const upcoming = occasions.data?.occasions.find(
    (o) => (o.status === "upcoming" || o.status === "today") && o.days_remaining >= 0 && o.days_remaining <= REMINDER_DAYS,
  );

  const reviewCount = all.filter((c) => c.stage === "plan_review").length;
  // The one thing to do next: a plan waiting for approval first, then a brief waiting for a plan.
  const focus = all.find((c) => c.stage === "plan_review") ?? all.find((c) => c.stage === "brief") ?? null;
  const draftCount = all.filter((c) => c.status === "draft").length;

  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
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

      {focus && <NextStepCard campaign={focus} accent={brand.data?.fields.accent_color ?? null} />}

      {all.length > 0 && (
        <section aria-label="Overview" className="mb-6 grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
          <Stat icon={HangerIcon} tint="bg-card" label="Campaigns" value={all.length} hint="In this business" />
          <Stat icon={ApproveIcon} tint="bg-stage-approval" label="Awaiting your review" value={reviewCount} hint="Plans ready to approve" />
          <Stat icon={BriefIcon} tint="bg-stage-brief" label="In draft" value={draftCount} hint="Not yet published" />
          <Stat
            icon={OccasionIcon}
            tint="bg-stage-creative"
            label="Next occasion"
            value={upcoming ? daysLabel(upcoming.days_remaining) : "None soon"}
            hint={upcoming ? upcoming.name : `Within ${REMINDER_DAYS} days`}
          />
        </section>
      )}

      {all.length > 0 && <StageBoard campaigns={all} />}

      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && <SetupCard brand={brand.data} outcome={params.brand} />}

      <div className="mb-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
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
        <div className="grid min-w-0 gap-6">
          {selected?.data ? (
            <CampaignInspector campaign={selected.data} plan={plan?.data ?? null} />
          ) : selectedId ? (
            <DecisionPanel aria-labelledby="inspector-missing">
              <h2 id="inspector-missing" className="text-lg font-semibold">
                Campaign not found
              </h2>
              <p className="text-sm text-panel-muted">It may belong to another business or have been removed.</p>
            </DecisionPanel>
          ) : (
            all.length > 0 && (
              <DecisionPanel aria-labelledby="inspector-empty">
                <h2 id="inspector-empty" className="text-lg font-semibold">
                  Campaign details
                </h2>
                <p className="text-sm text-panel-muted">Select a campaign to see its configuration, plan budget and history.</p>
              </DecisionPanel>
            )
          )}
          {upcoming && (
            <Card role="region" aria-labelledby="occasion-card-title">
              <CardContent className="space-y-3">
                <div className="flex items-center gap-2">
                  <OccasionIcon className="size-5" />
                  <h2 id="occasion-card-title" className="text-[1.0625rem] font-extrabold">
                    Upcoming occasion
                  </h2>
                </div>
                <div className="flex items-center gap-3">
                  <DateTile iso={upcoming.date} family="creative" />
                  <div className="min-w-0 text-sm">
                    <p className="font-bold text-foreground">{upcoming.name}</p>
                    <p className="text-muted-foreground">
                      {formatDay(upcoming.date)} · <strong className="font-bold text-foreground">{daysLabel(upcoming.days_remaining)}</strong>
                    </p>
                  </div>
                </div>
                <Button asChild variant="secondary" className="w-full">
                  <Link href="/occasions">View calendar</Link>
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card role="region" aria-labelledby="access-title">
          <CardHeader>
            <CardTitle className="flex items-center gap-3">
              <IconTile icon={ShieldIcon} tone="sun" />
              <SectionTitle id="access-title">What you can do here</SectionTitle>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2.5 text-sm">
              {capabilities.map((capability) => (
                <li key={capability} className="flex items-start gap-2.5">
                  <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.2} />
                  {capabilityLabels[capability] ?? capability}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {team.data ? (
          <TeamPanel
            members={team.data.members}
            canManage={capabilities.includes("manage_team_accounts_billing")}
            error={params.team_error}
            saved={params.team_saved === "1"}
          />
        ) : (
          <WorkspaceProblem code={toFailure(team.response.status, team.error).code} />
        )}
      </div>
    </>
  );
}

function Stat({ icon: Icon, tint, label, value, hint }: { icon: AppIcon; tint: string; label: string; value: ReactNode; hint: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 rounded-2xl p-4 md:p-5 ${tint}`}>
      <p className="flex items-center gap-2 text-sm font-bold text-foreground/75">
        <Icon className="size-[1.05rem] shrink-0" />
        {label}
      </p>
      <p className="text-[1.75rem] leading-tight font-extrabold tracking-tight tabular-nums">{value}</p>
      <p className="truncate text-xs text-foreground/65">{hint}</p>
    </div>
  );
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
    <section aria-labelledby="next-step-title" className="mb-6 flex flex-wrap overflow-hidden rounded-[1.75rem] bg-card">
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
    <section aria-labelledby="board-title" className="mb-6">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="board-title" className="text-[1.1875rem] font-extrabold">
          Campaigns by step
        </h2>
        <p className="text-sm text-muted-foreground">Cards move right as you approve.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {lanes.map(({ family, hint }) => {
          const style = stageStyle(family);
          const Icon = style.icon;
          const items = campaigns.filter((c) => stageFamily(c.stage) === family);
          return (
            <div key={family} className={`flex min-h-48 flex-col gap-2.5 rounded-[1.5rem] p-3 ${style.tint}`}>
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
                          className="block rounded-2xl bg-card p-3.5 transition-shadow hover:shadow-[0_6px_20px_rgb(29_27_31/0.08)]"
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
