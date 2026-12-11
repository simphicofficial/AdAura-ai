import type { Metadata } from "next";
import Link from "next/link";
import { FormMessage, PageTitle, SectionTitle } from "@/components/app/page";
import { HangerIllustration } from "@/components/app/sunny";
import { ApproveIcon, EditIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { NotFound } from "@/features/campaigns/not-found";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { DecisionForms } from "@/features/planning/decision-forms";
import { PlanHistory, PlanView } from "@/features/planning/plan-view";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Review your campaign plan" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ version?: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PlanPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const { version: rawVersion } = await searchParams;
  if (!UUID.test(id)) return <NotFound />;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const path = { campaign_id: id };
    const [campaign, plans] = await Promise.all([
      client.GET("/v1/campaigns/{campaign_id}", { params: { path } }),
      client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path } }),
    ]);
    const newest = plans.data?.versions[0]?.version;
    const asked = Number(rawVersion);
    const version = Number.isInteger(asked) && asked >= 1 ? asked : newest;
    const plan = version
      ? await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { ...path, version } } })
      : null;
    loaded = { campaign, plans, plan, newest };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Review your campaign plan</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { campaign, plans, plan, newest } = loaded;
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

  return (
    <>
      <CampaignHeader
        campaign={c}
        active="plan"
        title="Review your campaign plan"
        eyebrow={
          <Link className="hover:text-foreground hover:underline" href={`/campaigns/${c.id}`}>
            {c.name}
          </Link>
        }
        actions={
          <Button asChild variant="outline">
            <Link href={`/campaigns/${c.id}`}>
              <EditIcon />
              Edit campaign inputs
            </Link>
          </Button>
        }
      />

      {!shown ? (
        <Empty className="rounded-[1.75rem] bg-card">
          <EmptyHeader>
            <EmptyMedia>
              <HangerIllustration className="size-16" />
            </EmptyMedia>
            <EmptyTitle>
              <h2 className="text-lg font-semibold">No plan yet</h2>
            </EmptyTitle>
            <EmptyDescription>Draft a plan from the campaign brief first.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild>
              <Link href={`/campaigns/${c.id}`}>Go to the brief</Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="grid gap-6">
          {shown.version !== newest && (
            <FormMessage tone="info" role="note">
              This is an earlier version. <Link href={`/campaigns/${c.id}/plan`}>See the latest plan</Link>.
            </FormMessage>
          )}
          <PlanView campaign={c} plan={shown} />
          <Card
            aria-label="Plan decision"
            role="region"
            className={
              "bg-panel text-panel-foreground [&_h2]:text-panel-foreground" +
              (shown.version === newest && c.stage === "plan_review" && c.can_edit
                ? " sticky bottom-4 z-10 shadow-[0_-8px_30px_rgb(29_27_31/0.18)]"
                : "")
            }
          >
            <CardContent className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sun text-foreground" aria-hidden="true">
                  <ApproveIcon className="size-5" />
                </span>
                <div className="space-y-1">
                  <SectionTitle>Campaign plan</SectionTitle>
                  <p className="text-sm text-panel-muted">{c.guide.next_action}</p>
                </div>
              </div>
              {shown.version === newest && c.stage === "plan_review" ? (
                c.can_edit ? (
                  <DecisionForms
                    campaignId={c.id}
                    version={shown.version}
                    fingerprint={shown.fingerprint}
                    approveKey={newIdempotencyKey()}
                    rejectKey={newIdempotencyKey()}
                  />
                ) : (
                  <FormMessage tone="info" role="note">
                    Only an Owner or Editor can approve this plan.
                  </FormMessage>
                )
              ) : null}
            </CardContent>
          </Card>
          <PlanHistory campaignId={c.id} plans={plans.data} shown={shown.version} />
        </div>
      )}
    </>
  );
}
