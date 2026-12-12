import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader, PageTitle } from "@/components/app/page";
import { CardSkeleton } from "@/components/app/skeletons";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { OrganizationSettings } from "@/features/organization/organization-settings";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Business settings" };

type SearchParams = Promise<{ team_error?: string; team_saved?: string }>;

export default async function OrganizationPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  let me, team;
  try {
    const client = await getAuthorizedApiClient();
    [me, team] = await Promise.all([client.GET("/v1/me"), client.GET("/v1/members")]);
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
      <PageHeader
        eyebrow="Settings"
        title="Business settings"
        description={`Name, logo and members of ${me.data.business.name}. Ad accounts and role permissions are in Accounts & team.`}
      />
      <Suspense fallback={<CardSkeleton lines={6} />}>
        <OrganizationSettings
          members={team.data?.members ?? []}
          canManage={me.data.capabilities.includes("manage_team_accounts_billing")}
          error={params.team_error}
          saved={params.team_saved === "1"}
        />
      </Suspense>
    </>
  );
}
