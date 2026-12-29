import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { CardSkeleton } from "@/components/app/skeletons";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { EmailChoices } from "@/features/notifications/email-choices";
import { OrganizationSettings } from "@/features/organization/organization-settings";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Business settings" };

export default async function OrganizationPage() {
  let me, team, invitations, settings;
  try {
    const client = await getAuthorizedApiClient();
    [me, team, settings] = await Promise.all([getMe(), client.GET("/v1/members"), client.GET("/v1/business")]);
    // Only an Owner may read invitations.
    if (me.data?.capabilities.includes("manage_team_accounts_billing")) invitations = await client.GET("/v1/invitations");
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
    <Suspense fallback={<CardSkeleton lines={6} />}>
      <OrganizationSettings
        businessId={me.data.business.id}
        userId={me.data.user.id}
        role={me.data.role}
        settings={settings.data ?? null}
        members={team.data?.members ?? null}
        invitations={invitations?.data?.invitations ?? null}
        emailChoices={
          <Suspense fallback={<p>Loading your email choice…</p>}>
            <EmailChoices />
          </Suspense>
        }
      />
    </Suspense>
  );
}
