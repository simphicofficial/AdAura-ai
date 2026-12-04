import type { Metadata } from "next";
import { SetupCard } from "@/features/brand/setup-card";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { RoleBadge, capabilityLabels } from "@/features/identity/role-badge";
import { routeFailure } from "@/features/identity/route-failure";
import { TeamPanel } from "@/features/identity/team-panel";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign desk" };

type SearchParams = Promise<{ team_error?: string; team_saved?: string; brand?: string }>;

export default async function DeskPage({ searchParams }: { searchParams: SearchParams }) {
  const { team_error: teamError, team_saved: teamSaved, brand: brandOutcome } = await searchParams;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, team, brand] = await Promise.all([
      client.GET("/v1/me"),
      client.GET("/v1/members"),
      client.GET("/v1/brand"),
    ]);
    loaded = { me, team, brand };
  } catch {
    return (
      <>
        <h1>Campaign desk</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, team, brand } = loaded;
  if (!me.data) {
    return (
      <>
        <h1>Campaign desk</h1>
        {routeFailure(toFailure(me.response.status, me.error))}
      </>
    );
  }

  const { business, user, role, capabilities } = me.data;
  return (
    <>
      <p className="eyebrow">Signed in as {user.display_name ?? user.email ?? "team member"}</p>
      <div className="desk-heading">
        <h1>{business.name}</h1>
        <RoleBadge role={role} />
      </div>
      {/* A brand profile that cannot be read is left out: it must not block the rest of the desk. */}
      {brand.data && <SetupCard brand={brand.data} outcome={brandOutcome} />}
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
            error={teamError}
            saved={teamSaved === "1"}
          />
        ) : (
          <WorkspaceProblem code={toFailure(team.response.status, team.error).code} />
        )}
      </div>
    </>
  );
}
