import type { Metadata } from "next";
import Link from "next/link";
import { GuideSteps } from "@/features/campaigns/guide-steps";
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
        <h1>Review your campaign plan</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { campaign, plans, plan, newest } = loaded;
  if (campaign.response.status === 404) return <NotFound />;
  if (!campaign.data || !plans.data) {
    return (
      <>
        <h1>Review your campaign plan</h1>
        {routeFailure(toFailure(campaign.response.status, campaign.error ?? plans.error))}
      </>
    );
  }
  const c = campaign.data;
  const shown = plan?.data;

  return (
    <>
      <p className="eyebrow">
        <Link href={`/campaigns/${c.id}`}>{c.name}</Link>
      </p>
      <div className="page-heading">
        <h1>Review your campaign plan</h1>
        <Link className="button-link secondary" href={`/campaigns/${c.id}`}>
          Edit campaign inputs
        </Link>
      </div>
      <GuideSteps guide={c.guide} />

      {!shown ? (
        <section className="card notice">
          <h2>No plan yet</h2>
          <p>Draft a plan from the campaign brief first.</p>
          <Link className="button-link" href={`/campaigns/${c.id}`}>
            Go to the brief
          </Link>
        </section>
      ) : (
        <>
          {shown.version !== newest && (
            <p className="form-message info" role="note">
              This is an earlier version. <Link href={`/campaigns/${c.id}/plan`}>See the latest plan</Link>.
            </p>
          )}
          <PlanView campaign={c} plan={shown} />
          <footer className="plan-footer">
            <div>
              <h2>Campaign plan</h2>
              <p className="muted">{c.guide.next_action}</p>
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
                <p className="form-message info" role="note">
                  Only an Owner or Editor can approve this plan.
                </p>
              )
            ) : null}
          </footer>
          <PlanHistory campaignId={c.id} plans={plans.data} shown={shown.version} />
        </>
      )}
    </>
  );
}
