import type { Metadata } from "next";
import Link from "next/link";
import { SetupCard } from "@/features/brand/setup-card";
import { CampaignInspector } from "@/features/campaigns/campaign-inspector";
import { CampaignTable } from "@/features/campaigns/campaign-table";
import type { DeskTab } from "@/features/campaigns/stages";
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
        <h1>Campaign desk</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, team, brand, campaigns, occasions, selected, plan } = loaded;
  if (!me.data) {
    return (
      <>
        <h1>Campaign desk</h1>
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

  return (
    <>
      <p className="eyebrow">Signed in as {user.display_name ?? user.email ?? "team member"}</p>
      <div className="desk-heading">
        <h1>{business.name}</h1>
        <RoleBadge role={role} />
        {canCreate && (
          <Link className="button-link secondary desk-create" href="/campaigns/new">
            Create campaign
          </Link>
        )}
      </div>
      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && <SetupCard brand={brand.data} outcome={params.brand} />}

      <div className="desk-campaigns">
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
        <div className="desk-side">
          {selected?.data ? (
            <CampaignInspector campaign={selected.data} plan={plan?.data ?? null} />
          ) : selectedId ? (
            <section className="inspector" aria-labelledby="inspector-missing">
              <h2 id="inspector-missing">Campaign not found</h2>
              <p>It may belong to another business or have been removed.</p>
            </section>
          ) : (
            all.length > 0 && (
              <section className="inspector" aria-labelledby="inspector-empty">
                <h2 id="inspector-empty">Campaign details</h2>
                <p>Select a campaign to see its configuration, plan budget and history.</p>
              </section>
            )
          )}
          {upcoming && (
            <section className="card occasion-card" aria-labelledby="occasion-card-title">
              <p className="eyebrow" id="occasion-card-title">
                Upcoming occasion
              </p>
              <p className="occasion-card-name">{upcoming.name}</p>
              <p>
                {formatDay(upcoming.date)} · <strong>{daysLabel(upcoming.days_remaining)}</strong>
              </p>
              <Link className="text-link" href="/occasions">
                View calendar
              </Link>
            </section>
          )}
        </div>
      </div>

      <div className="desk-grid">
        <section className="card" aria-labelledby="access-title">
          <h2 id="access-title">What you can do here</h2>
          <ul className="capability-list">
            {capabilities.map((capability) => (
              <li key={capability}>{capabilityLabels[capability] ?? capability}</li>
            ))}
          </ul>
        </section>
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
