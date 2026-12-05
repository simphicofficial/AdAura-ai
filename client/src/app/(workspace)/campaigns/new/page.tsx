import type { Metadata } from "next";
import Link from "next/link";
import { CreateCampaignForm } from "@/features/campaigns/create-form";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New campaign" };

type SearchParams = Promise<{ occasion?: string }>;

export default async function NewCampaignPage({ searchParams }: { searchParams: SearchParams }) {
  const { occasion } = await searchParams;
  const occasionRef = occasion && /^[0-9a-f-]{36}\|[0-9A-Za-z-]{1,40}$/i.test(occasion) ? occasion : undefined;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, prefill, occasions] = await Promise.all([
      client.GET("/v1/me"),
      client.GET("/v1/campaigns/prefill"),
      occasionRef ? client.GET("/v1/occasions") : null,
    ]);
    loaded = { me, prefill, occasions };
  } catch {
    return (
      <>
        <h1>New campaign</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, prefill, occasions } = loaded;
  if (!me.data) {
    return (
      <>
        <h1>New campaign</h1>
        {routeFailure(toFailure(me.response.status, me.error))}
      </>
    );
  }
  const canCreate = me.data.capabilities.includes("edit_brand_and_drafts");
  const [occasionId] = occasionRef?.split("|") ?? [];
  const occasionName = occasions?.data?.occasions.find((o) => o.occasion_id === occasionId)?.name;

  return (
    <>
      <p className="eyebrow">Campaign desk</p>
      <h1>Create a campaign</h1>
      <div className="campaign-layout">
        <section className="card" aria-labelledby="details-title">
          <div className="card-head">
            <h2 id="details-title">Campaign details</h2>
            <span className="status-badge status-ready">Guided mode</span>
          </div>
          {!canCreate ? (
            <p className="form-message info" role="note">
              Only an Owner or Editor can create a campaign.
            </p>
          ) : !prefill.data ? (
            routeFailure(toFailure(prefill.response.status, prefill.error))
          ) : !prefill.data.brand_complete ? (
            <div className="blocked">
              <p className="form-message error" role="alert">
                Complete the brand profile before creating a campaign.
              </p>
              <Link className="button-link" href="/onboarding">
                Finish brand setup
              </Link>
            </div>
          ) : (
            <CreateCampaignForm
              prefill={prefill.data}
              idempotencyKey={newIdempotencyKey()}
              occasion={occasionRef}
              occasionName={occasionName}
            />
          )}
        </section>
        <aside className="card guide-card" aria-labelledby="guide-title">
          <h2 id="guide-title">What happens next</h2>
          <ol className="guide-list">
            <li>
              <strong>Campaign brief.</strong> Name the campaign and choose its objective, product and how it is shown.
            </li>
            <li>
              <strong>Plan.</strong> AdAura drafts the audience, message, dates, posting cadence and budget for Facebook Feed.
            </li>
            <li>
              <strong>Approve the plan.</strong> You review it, edit anything and approve that exact version.
            </li>
            <li>
              <strong>Creative inputs.</strong> Add product images and, for an on-model campaign, a model and fitting.
            </li>
          </ol>
          <p>Nothing is generated or published until you approve each step.</p>
        </aside>
      </div>
    </>
  );
}
