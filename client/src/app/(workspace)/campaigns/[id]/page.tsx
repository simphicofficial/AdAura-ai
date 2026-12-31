import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FreshLink } from "@/components/app/fresh-link";
import { Facts, FormMessage, PageTitle } from "@/components/app/page";
import { planningOf, storedBrief } from "@/features/campaigns/brief";
import { BriefForm } from "@/features/campaigns/brief-form";
import { BriefSection } from "@/features/campaigns/brief-sections";
import { BriefSummary } from "@/features/campaigns/brief-summary";
import { CampaignHeader } from "@/features/campaigns/campaign-header";
import { NotFound } from "@/features/campaigns/not-found";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { languageLabel } from "@/features/brand/language-label";
import { planApproved } from "@/features/creative/load-campaign";
import { loadProductImages } from "@/features/creative/load-product-images";
import { categoryFor } from "@/features/overview/categories";
import { DraftProgress } from "@/features/planning/draft-progress";
import { ProposalSummary } from "@/features/planning/proposal-summary";
import type { ApprovalOut } from "@/features/shared/api-types";
import { objectiveLabels, presentationLabels, todayInPakistan } from "@/features/shared/format";
import { isUuid } from "@/lib/uuid";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign brief" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ job?: string }>;


/** True when the newest G1 approval was withdrawn by a later change and nothing replaced it (FR-095). */
function approvalWithdrawn(decisions: ApprovalOut[]): boolean {
  const approvals = decisions
    .filter((d) => d.gate === "g1" && d.decision === "approved")
    .sort((a, b) => b.decided_at.localeCompare(a.decided_at));
  return approvals.length > 0 && !approvals.some((a) => a.standing) && approvals[0].superseded_at !== null;
}

async function mainPhoto(campaignId: string): Promise<string | null> {
  const saved = await loadProductImages(campaignId);
  return "failure" in saved ? null : (saved.images.find((image) => image.id === saved.mainId)?.src ?? null);
}

export default async function CampaignBriefPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const query = await searchParams;
  if (!isUuid(id)) return <NotFound />;
  const jobId = query.job && isUuid(query.job) ? query.job : undefined;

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
  const profile = brand.data?.fields;
  const { planning, currency } = planningOf(c, latest, todayInPakistan(), profile?.target_audience ?? "");
  const reviewing = c.stage === "plan_review" && latest !== null;
  const finished = c.status === "completed";
  const settled = c.stage !== "brief" && c.stage !== "planning" && !reviewing && latest !== null;
  // The draft this page was following is ready: show it, as the prototype does.
  if (jobId && reviewing && !failed && c.can_edit) redirect(`/campaigns/${c.id}/plan`);
  const photo = planApproved(c) ? await mainPhoto(c.id) : null;

  return (
    <>
      <CampaignHeader
        campaign={c}
        active="brief"
        title={
          <>
            Campaign <em>brief.</em>
          </>
        }
      />
      {c.stage === "planning" && <DraftProgress campaignId={c.id} jobId={jobId} />}
      <div aria-live="polite" className="empty:hidden mb-6 grid gap-3">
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
            Your plan could not be loaded. The rest of the brief is up to date. <FreshLink href={`/campaigns/${c.id}`}>Reload</FreshLink> to try again.
          </FormMessage>
        )}
      </div>

      {c.can_edit ? (
        <BriefForm
          key={c.id}
          campaign={c}
          plan={latest}
          planning={planning}
          currency={currency}
          occasions={upcoming}
          category={category}
          brand={{ market: profile?.primary_market ?? "", voice: profile?.brand_voice ?? "", language: languageLabel(profile?.copy_language) }}
          photo={photo}
          idempotencyKey={newIdempotencyKey()}
          failed={Boolean(failed)}
        />
      ) : (
        <div className="builder">
          <div className="work">
            <div className="editor">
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
                    {c.stage === "planning"
                      ? "A plan is being drafted."
                      : finished
                        ? "This campaign has no plan."
                        : "No plan yet. An Owner or Editor can ask AdAura to draft one."}
                  </p>
                )}
              </BriefSection>
            </div>
            <BriefSummary brief={{ ...storedBrief(c).values, ...planning }} category={category} currency={currency} photo={photo} note={finished ? "This campaign is finished, so its brief can no longer change." : "Only an Owner or Editor can change this brief."} />
          </div>
        </div>
      )}
    </>
  );
}
