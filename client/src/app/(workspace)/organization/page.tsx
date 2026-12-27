import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { CardSkeleton } from "@/components/app/skeletons";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { OrganizationSettings } from "@/features/organization/organization-settings";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Business settings" };

type SearchParams = Promise<{ team_error?: string; team_saved?: string }>;

export default async function OrganizationPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  let me, team, settings;
  try {
    const client = await getAuthorizedApiClient();
    [me, team, settings] = await Promise.all([getMe(), client.GET("/v1/members"), client.GET("/v1/business")]);
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Business settings</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!me.data) {
    return (
      <>
        <PageTitle className="mb-6">Business settings</PageTitle>
        {routeFailure(toFailure(me.response.status, me.error))}
      </>
    );
  }
  return (
    <>
      <header className="mb-6 grid gap-1.5">
        <p className="text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase">Workspace settings</p>
        <PageTitle>
          Business <em className="display-accent">settings.</em>
        </PageTitle>
      </header>
      <Suspense fallback={<CardSkeleton lines={6} />}>
        <OrganizationSettings
          settings={settings.data ?? null}
          members={team.data?.members ?? []}
          canManage={me.data.capabilities.includes("manage_team_accounts_billing")}
          error={params.team_error}
          saved={params.team_saved === "1"}
        />
      </Suspense>
    </>
  );
}
