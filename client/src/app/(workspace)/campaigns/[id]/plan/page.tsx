import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { FreshLink } from "@/components/app/fresh-link";
import { FormMessage, PageTitle } from "@/components/app/page";
import { HangerIllustration } from "@/components/app/sunny";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { CampaignHeader, whenWords } from "@/features/campaigns/campaign-header";
import { NotFound } from "@/features/campaigns/not-found";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { DraftProgress } from "@/features/planning/draft-progress";
import { PlanDecision } from "@/features/planning/plan-decision";
import { PlanHistory, PlanView } from "@/features/planning/plan-view";
import { languageLabel } from "@/features/brand/language-label";
import { isUuid } from "@/lib/uuid";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Review your campaign plan" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ version?: string }>;


/** In place of the plan when there is none to show, with the way on. */
function PlanMissing({ title, action, children }: { title: string; action: ReactNode; children: ReactNode }) {
  return (
    <Empty className="rounded-[1.75rem] bg-card">
      <EmptyHeader>
        <EmptyMedia>
          <HangerIllustration className="size-16" />
        </EmptyMedia>
        <EmptyTitle>
          <h2 className="text-lg font-semibold">{title}</h2>
        </EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>{action}</Button>
      </EmptyContent>
    </Empty>
  );
}

export default async function PlanPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { version: rawVersion } = await searchParams;
  if (!isUuid(id)) return <NotFound />;
  const asked = /^[1-9]\d*$/.test(rawVersion ?? "") ? Number(rawVersion) : undefined;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const path = { campaign_id: id };
    const [campaign, plans, brand] = await Promise.all([
      client.GET("/v1/campaigns/{campaign_id}", { params: { path } }),
      client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path } }),
      client.GET("/v1/brand"),
    ]);
    const newest = plans.data?.versions[0]?.version;
    const version = asked ?? newest;
    const plan = version
      ? await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { ...path, version } } })
      : null;
    loaded = { campaign, plans, plan, newest, profile: brand.data?.fields };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Review your campaign plan</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { campaign, plans, plan, newest, profile } = loaded;
  if (campaign.response.status === 404) return <NotFound />;
  if (!campaign.data || !plans.data) {
    return (
      <>
        <PageTitle className="mb-6">Review your campaign plan</PageTitle>
        {routeFailure(toFailure(campaign.response.status, campaign.error ?? plans.error))}
      </>
    );
  }
  const c = campaign.data;
  const shown = plan?.data;
  const home = `/campaigns/${c.id}/plan`;
  // Too large a number is refused as input; to the member it is the same.
  const unknownVersion = asked !== undefined && [404, 422].includes(plan?.response.status ?? 0);

  return (
    <>
      <CampaignHeader
        campaign={c}
        active="plan"
        title={<>Campaign <em>plan.</em></>}
        status={shown && `Version ${shown.version}, ${shown.source === "edited" ? "edited" : "drafted"} ${whenWords(shown.created_at)}`}
      />

      {c.stage === "planning" && <DraftProgress campaignId={c.id} />}
      {!shown ? (
        plan ? (
          unknownVersion ? (
            <PlanMissing title="Version not found" action={<FreshLink href={home}>See the latest plan</FreshLink>}>
              This campaign has no version {asked} of its plan.
            </PlanMissing>
          ) : (
            <PlanMissing title="The plan could not be loaded" action={<FreshLink href={rawVersion ? `${home}?version=${asked}` : home}>Try again</FreshLink>}>
              Nothing has changed in your campaign.
            </PlanMissing>
          )
        ) : (
          c.stage !== "planning" && (
            <PlanMissing title="No plan yet" action={<Link href={`/campaigns/${c.id}`}>Go to the brief</Link>}>
              Draft a plan from the campaign brief first.
            </PlanMissing>
          )
        )
      ) : (
        <div className="grid min-w-0 gap-5 [overflow-wrap:anywhere]">
          {shown.version !== newest && (
            <FormMessage tone="info" role="note">
              This is an earlier version. <FreshLink href={`/campaigns/${c.id}/plan`}>See the latest plan</FreshLink>.
            </FormMessage>
          )}
          <PlanView key={`${shown.version}-${c.stage}`} campaign={c} plan={shown} brand={{ name: profile?.brand_name ?? "", market: profile?.primary_market ?? "", language: languageLabel(profile?.copy_language) }}>
            {shown.version === newest && c.stage !== "planning" && <PlanDecision campaign={c} plans={plans.data} plan={shown} />}
            <PlanHistory campaignId={c.id} plans={plans.data} shown={shown.version} />
          </PlanView>
        </div>
      )}
    </>
  );
}
