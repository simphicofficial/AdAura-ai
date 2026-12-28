import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts, FormMessage, PageTitle } from "@/components/app/page";
import { blankPlanning, offeredOccasion, planningFrom, storedBrief } from "@/features/campaigns/brief";
import { BriefForm } from "@/features/campaigns/brief-form";
import { BriefSection } from "@/features/campaigns/brief-sections";
import { BriefSummary } from "@/features/campaigns/brief-summary";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { Button } from "@/components/ui/button";
import { NotFound } from "@/features/campaigns/not-found";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { categoryFor } from "@/features/overview/categories";
import { BudgetHero } from "@/features/planning/budget-hero";
import { DraftProgress } from "@/features/planning/draft-progress";
import { ProposalForm } from "@/features/planning/proposal-form";
import { ProposalSummary } from "@/features/planning/proposal-summary";
import type { ApprovalOut } from "@/features/shared/api-types";
import { objectiveLabels, PLACEMENT, presentationLabels } from "@/features/shared/format";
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

/** The proposed or approved plan, as the brief's last section. */
function ProposalSection({ children }: { children: ReactNode }) {
  return (
    <BriefSection number={4} title="Your proposed campaign">
      {children}
    </BriefSection>
  );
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
    const [campaign, plans, occasions, brand] = await Promise.all([
      client.GET("/v1/campaigns/{campaign_id}", { params: { path } }),
      client.GET("/v1/campaigns/{campaign_id}/plans", { params: { path } }),
      client.GET("/v1/occasions"),
      client.GET("/v1/brand"),
    ]);
    const newest = plans.data?.versions[0];
    const plan = newest
      ? await client.GET("/v1/campaigns/{campaign_id}/plans/{version}", { params: { path: { ...path, version: newest.version } } })
      : null;
    // A finished job is read only when drafting is over, so its failure can be explained.
    const job = jobId && campaign.data && campaign.data.stage !== "planning"
      ? await client.GET("/v1/jobs/{job_id}", { params: { path: { job_id: jobId } } })
      : null;
    loaded = { campaign, plans, occasions, brand, plan, job };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Campaign brief</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { campaign, plans, occasions, brand, plan, job } = loaded;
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
  const planUnread = !plans.data || (plan !== null && !plan.data);
  // The address keeps naming the failed draft after a later one has succeeded.
  const overtaken = Boolean(latest && job?.data?.finished_at && latest.created_at > job.data.finished_at);
  const failed = job?.data?.status === "failed" && !overtaken ? job.data : null;
  const withdrawn = c.stage === "brief" && approvalWithdrawn(plans.data?.decisions ?? []);
  const upcoming = occasions.data?.occasions ?? null;
  const category = categoryFor(brand.data?.fields.fashion_category);
  const planning = latest ? planningFrom(latest.brief, upcoming, new Date().toISOString().slice(0, 10)) : blankPlanning;
  const chosen = offeredOccasion(upcoming, query.occasion);
  const reviewing = c.stage === "plan_review" && latest !== null;
  const settled = c.stage !== "brief" && c.stage !== "planning" && !reviewing && latest !== null;

  return (
    <>
      <CampaignHeader
        campaign={c}
        active="brief"
        title={
          <>
            Campaign <em className="display-accent">brief.</em>
          </>
        }
      />
      {c.stage === "planning" && <DraftProgress campaignId={c.id} jobId={jobId} />}
      <div aria-live="polite" className="empty:hidden mb-6 grid gap-3">
        {query.approved === "1" && c.stage === "creative_input" && (
          <FormMessage tone="success" role="status">
            Plan approved. The next step is adding product images.
          </FormMessage>
        )}
        {withdrawn && !failed && (
          <FormMessage tone="info" role="status">
            The plan approval was withdrawn because the campaign changed. Draft the plan again to continue.
          </FormMessage>
        )}
        {/* A failed draft returns to the brief, or to review when a redraft was asked for there. */}
        {failed && c.stage !== "planning" && (
          <FormMessage tone="error" role="alert">
            <p>The plan could not be drafted.</p>
            {failed.user_message && <p>{failed.user_message}</p>}
          </FormMessage>
        )}
        {planUnread && (
          <FormMessage tone="error" role="alert">
            Your plan could not be loaded. The rest of the brief is up to date. <Link href={`/campaigns/${c.id}`}>Reload</Link> to try again.
          </FormMessage>
        )}
        {reviewing && !failed && (
          <FormMessage tone="success" role="status">
            Your plan is ready. <a href="#brief-4">Check it below</a> and change anything you like, then review and approve it.
          </FormMessage>
        )}
      </div>

      {c.can_edit ? (
        <BriefForm
          key={c.id}
          campaign={c}
          plan={latest}
          planning={chosen ? { ...planning, occasion: chosen } : planning}
          occasions={upcoming}
          category={category}
          idempotencyKey={newIdempotencyKey()}
          failed={Boolean(failed)}
        >
          {reviewing && (
            <ProposalSection>
              <div className="grid gap-4">
                <BudgetHero plan={latest} amountMinor={latest.brief.total_minor}>
                  <p className="mt-1 text-xs text-panel-muted">
                    {PLACEMENT} · {latest.brief.budget.kind === "daily" ? "daily budget" : "lifetime budget"} · version {latest.version}
                  </p>
                </BudgetHero>
                <ProposalForm
                  key={latest.version}
                  campaignId={c.id}
                  plan={latest}
                  submitLabel="Save and review plan"
                  secondary={
                    <Button asChild variant="outline">
                      <Link href={`/campaigns/${c.id}/plan`}>Review full plan</Link>
                    </Button>
                  }
                />
              </div>
            </ProposalSection>
          )}
          {settled && (
            <ProposalSection>
              <ProposalSummary plan={latest} />
            </ProposalSection>
          )}
        </BriefForm>
      ) : (
        <div className="@container">
          <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
            <div className="grid min-w-0 content-start gap-5">
              <BriefSection number={1} title="Campaign details">
                <Facts
                  items={[
                    { label: "Campaign name", value: c.name },
                    { label: "Objective", value: objectiveLabels[c.objective] ?? c.objective },
                    { label: "Product or collection", value: c.product_name },
                    ...(c.product_description ? [{ label: "Product description", value: c.product_description }] : []),
                    { label: "Photo style", value: presentationLabels[c.presentation_mode] ?? c.presentation_mode },
                  ]}
                />
              </BriefSection>
              <BriefSection number={2} title="Your proposed campaign">
                {(reviewing || settled) ? (
                  <div className="grid gap-4">
                    <ProposalSummary plan={latest} />
                    <Link href={`/campaigns/${c.id}/plan`} className="justify-self-start text-sm font-medium text-rusty-spice hover:underline">
                      See the full plan
                    </Link>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {c.stage === "planning" ? "A plan is being drafted." : "No plan yet. An Owner or Editor can ask AdAura to draft one."}
                  </p>
                )}
              </BriefSection>
            </div>
            <BriefSummary brief={{ ...storedBrief(c).values, ...planning }} occasions={upcoming} category={category} plan={reviewing || settled ? latest.brief : undefined} />
          </div>
        </div>
      )}
    </>
  );
}
