import type { Metadata } from "next";
import Link from "next/link";
import { DetailsForm } from "@/features/campaigns/details-form";
import { NotFound } from "@/features/campaigns/not-found";
import { GuideSteps } from "@/features/campaigns/guide-steps";
import { statusLabel } from "@/features/campaigns/stages";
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
        <h1>Campaign brief</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { campaign, plans, occasions, plan, job } = loaded;
  if (campaign.response.status === 404) return <NotFound />;
  if (!campaign.data) {
    return (
      <>
        <h1>Campaign brief</h1>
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
      <p className="eyebrow">
        {statusLabel(c.status)} · <Link href={`/desk?campaign=${c.id}`}>Campaign desk</Link>
      </p>
      <h1>{c.name}</h1>
      <GuideSteps guide={c.guide} />
      <div aria-live="polite">
        {query.approved === "1" && c.stage === "creative_input" && (
          <p className="form-message success" role="status">
            Plan approved. The next step is adding product images.
          </p>
        )}
        {withdrawn && (
          <p className="form-message info" role="status">
            The plan approval was withdrawn because the campaign changed. Draft or review the plan again.
          </p>
        )}
      </div>

      <div className="campaign-layout">
        <div className="campaign-main">
          <section className="card" aria-labelledby="details-title">
            <div className="card-head">
              <h2 id="details-title">Campaign details</h2>
              <span className="status-badge status-ready">Guided mode</span>
            </div>
            <DetailsForm key={c.revision} campaign={c} />
          </section>
          <section className="brand-note" aria-label="Brand context">
            <p>
              <strong>Your brand is already here.</strong> Brand version v{c.brand_version} informs this plan. Later brand edits do
              not change this campaign.
            </p>
          </section>
        </div>

        <section className="proposal-panel" aria-labelledby="proposal-title">
          <div className="card-head">
            <h2 id="proposal-title">Your proposed campaign</h2>
            {c.stage === "plan_review" && c.can_edit && <span className="status-badge status-ready">Editable proposal</span>}
          </div>

          {c.stage === "planning" &&
            (jobId ? (
              <JobWatcher jobId={jobId} label="Drafting your plan" />
            ) : (
              <p className="job-status" role="status">
                A plan is being drafted. <Link href={`/campaigns/${c.id}`}>Reload</Link> to check.
              </p>
            ))}

          {/* A failed draft returns to the brief, or to review when a redraft was asked for there. */}
          {failed && c.stage !== "planning" && (
            <div className="form-message error" role="alert">
              <p>The plan could not be drafted.</p>
              {failed.user_message && <p>{failed.user_message}</p>}
            </div>
          )}

          {c.stage === "brief" && (
            <>
              {c.can_edit ? (
                <RequestPlanForm
                  campaignId={c.id}
                  occasions={occasions.data?.occasions ?? []}
                  occasion={query.occasion}
                  idempotencyKey={newIdempotencyKey()}
                  retry={Boolean(failed)}
                />
              ) : (
                <p className="panel-note">No plan yet. An Owner or Editor can ask AdAura to draft one.</p>
              )}
            </>
          )}

          {c.stage === "plan_review" && latest &&
            (c.can_edit ? (
              <ProposalForm key={latest.version} campaignId={c.id} plan={latest} />
            ) : (
              <>
                <ProposalSummary plan={latest} />
                <Link className="button-link inverse" href={`/campaigns/${c.id}/plan`}>
                  Review full plan
                </Link>
              </>
            ))}

          {c.stage !== "brief" && c.stage !== "planning" && c.stage !== "plan_review" && latest && (
            <>
              <ProposalSummary plan={latest} />
              <Link className="button-link inverse" href={`/campaigns/${c.id}/plan`}>
                View the approved plan
              </Link>
            </>
          )}
        </section>
      </div>
    </>
  );
}
