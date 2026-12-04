import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MembershipPending, WorkspaceProblem } from "@/features/identity/membership-pending";
import { RoleBadge, capabilityLabels } from "@/features/identity/role-badge";
import { TeamPanel } from "@/features/identity/team-panel";
import { getAuthorizedApiClient, toFailure, type ApiFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign desk" };

type SearchParams = Promise<{ team_error?: string; team_saved?: string }>;

function routeFailure(failure: ApiFailure) {
  // The layout already found a Clerk session, so redirecting a 401 to /sign-in would loop
  // (Clerk sends a signed-in visitor straight back here). Explain the rejection instead.
  if (failure.status === 401) return <WorkspaceProblem code="session_rejected" />;
  if (failure.code === "organization_required") redirect("/select-business");
  return failure.code === "membership_pending" ? (
    <MembershipPending />
  ) : (
    <WorkspaceProblem code={failure.code} />
  );
}

export default async function DeskPage({ searchParams }: { searchParams: SearchParams }) {
  const { team_error: teamError, team_saved: teamSaved } = await searchParams;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, team] = await Promise.all([client.GET("/v1/me"), client.GET("/v1/members")]);
    loaded = { me, team };
  } catch {
    return (
      <>
        <h1>Campaign desk</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, team } = loaded;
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
