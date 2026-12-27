import type { Metadata } from "next";
import Link from "next/link";
import { FormMessage, PageTitle, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { BriefIcon, SparkleIcon, SwatchIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader } from "@/components/ui/card";
import { DetailsForm } from "@/features/campaigns/details-form";
import { NotFound } from "@/features/campaigns/not-found";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { ProposalForm } from "@/features/planning/proposal-form";
import { ProposalSummary } from "@/features/planning/proposal-summary";
import { RequestPlanForm } from "@/features/planning/request-form";
import type { ApprovalOut } from "@/features/shared/api-types";
import { JobWatcher } from "@/features/shared/job-watcher";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign brief" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ job?: string; occasion?: string; approved?: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the newest G1 approval was withdrawn by a later change and nothing replaced it (FR-095). */
function approvalWithdrawn(decisions: ApprovalOut[]): boolean {
  const approvals = decisions
    .filter((d) => d.gate === "g1" && d.decision === "approved")
    .sort((a, b) => b.decided_at.localeCompare(a.decided_at));
  return approvals.length > 0 && !approvals.some((a) => a.standing) && approvals[0].superseded_at !== null;
}

export default async function CampaignBriefPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const query = await searchParams;
  if (!UUID.test(id)) return <NotFound />;
  const jobId = query.job && UUID.test(query.job) ? query.job : undefined;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const path = { campaign_id: id };
    const [campaign, plans, occasions] = await Promise.all([
      client.GET("/v1/campaigns/{campaign_id}", { params: { path } }),
      client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path } }),
      client.GET("/v1/occasions"),
    ]);
    const newest = plans.data?.versions[0];
    const plan = newest
      ? await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { ...path, version: newest.version } } })
      : null;
    // A finished job is read only when drafting is over, so its failure can be explained.
    const job = jobId && campaign.data && campaign.data.stage !== "planning"
      ? await client.GET("/v1/jobs/{job_id}", { params: { path: { job_id: jobId } } })
      : null;
    loaded = { campaign, plans, occasions, plan, job };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Campaign brief</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { campaign, plans, occasions, plan, job } = loaded;
  if (campaign.response.status === 404) return <NotFound />;
  if (!campaign.data) {
    return (
      <>
        <PageTitle className="mb-6">Campaign brief</PageTitle>
        {routeFailure(toFailure(campaign.response.status, campaign.error))}
      </>
    );
  }

  const c = campaign.data;
  const latest = plan?.data ?? null;
  const failed = job?.data?.status === "failed" ? job.data : null;
  const withdrawn = c.stage === "brief" && approvalWithdrawn(plans.data?.decisions ?? []);

  return (
    <>
      <CampaignHeader
        campaign={c}
        active="brief"
        title={c.name}
        eyebrow={
          <Link className="hover:text-foreground hover:underline" href={`/campaigns?campaign=${c.id}`}>
            Campaigns
          </Link>
        }
      />
      <div aria-live="polite" className="empty:hidden mb-6 grid gap-3">
        {query.approved === "1" && c.stage === "creative_input" && (
          <FormMessage tone="success" role="status">
            Plan approved. The next step is adding product images.
          </FormMessage>
        )}
        {withdrawn && (
          <FormMessage tone="info" role="status">
            The plan approval was withdrawn because the campaign changed. Draft or review the plan again.
          </FormMessage>
        )}
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)]">
        <div className="grid min-w-0 gap-6">
          <Card role="region" aria-labelledby="details-title">
            <CardHeader className="border-b">
              <div className="flex items-center gap-3">
                <IconTile icon={BriefIcon} tone="brief" />
                <SectionTitle id="details-title">Campaign details</SectionTitle>
              </div>
              <CardAction>
                <Badge variant="info">
                  <SparkleIcon />
                  Guided mode
                </Badge>
              </CardAction>
            </CardHeader>
            <CardContent>
              <DetailsForm key={c.revision} campaign={c} />
            </CardContent>
          </Card>
          <section aria-label="Brand context" className="flex items-start gap-3 rounded-2xl bg-stage-brief px-5 py-4 text-sm text-foreground/80">
            <SwatchIcon className="mt-0.5 size-5 shrink-0 text-stage-brief-ink" />
            <p>
              <strong className="font-semibold text-foreground">Your brand is already here.</strong> Brand version v{c.brand_version} informs
              this plan. Later brand edits do not change this campaign.
            </p>
          </section>
        </div>

        <Card role="region" aria-labelledby="proposal-title" className="min-w-0 gap-0 overflow-hidden py-0 xl:sticky xl:top-24">
          <CardHeader className="border-b bg-sun-soft py-4">
            <div className="flex items-center gap-3">
              <IconTile icon={SparkleIcon} tone="sun" />
              <SectionTitle id="proposal-title">Your proposed campaign</SectionTitle>
            </div>
            {c.stage === "plan_review" && c.can_edit && (
              <CardAction>
                <Badge variant="success">Editable proposal</Badge>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="grid gap-4 py-5">
            {c.stage === "planning" &&
              (jobId ? (
                <JobWatcher jobId={jobId} label="Drafting your plan" />
              ) : (
                <p className="text-sm text-muted-foreground" role="status">
                  A plan is being drafted.{" "}
                  <Link className="font-bold text-foreground underline" href={`/campaigns/${c.id}`}>
                    Reload
                  </Link>{" "}
                  to check.
                </p>
              ))}

            {/* A failed draft returns to the brief, or to review when a redraft was asked for there. */}
            {failed && c.stage !== "planning" && (
              <FormMessage tone="error" role="alert">
                <p>The plan could not be drafted.</p>
                {failed.user_message && <p>{failed.user_message}</p>}
              </FormMessage>
            )}

            {c.stage === "brief" &&
              (c.can_edit ? (
                <RequestPlanForm
                  campaignId={c.id}
                  occasions={occasions.data?.occasions ?? []}
                  occasion={query.occasion}
                  idempotencyKey={newIdempotencyKey()}
                  retry={Boolean(failed)}
                />
              ) : (
                <p className="text-sm text-muted-foreground">No plan yet. An Owner or Editor can ask AdAura to draft one.</p>
              ))}

            {c.stage === "plan_review" &&
              latest &&
              (c.can_edit ? (
                <ProposalForm key={latest.version} campaignId={c.id} plan={latest} />
              ) : (
                <>
                  <ProposalSummary plan={latest} />
                  <Button asChild size="lg">
                    <Link href={`/campaigns/${c.id}/plan`}>Review full plan</Link>
                  </Button>
                </>
              ))}

            {c.stage !== "brief" && c.stage !== "planning" && c.stage !== "plan_review" && latest && (
              <>
                <ProposalSummary plan={latest} />
                <Button asChild variant="outline" size="lg">
                  <Link href={`/campaigns/${c.id}/plan`}>View the approved plan</Link>
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
