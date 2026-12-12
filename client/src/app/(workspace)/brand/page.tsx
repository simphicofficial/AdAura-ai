import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader, PageTitle, StatusBadge } from "@/components/app/page";
import { CardSkeleton } from "@/components/app/skeletons";
import { BrandForm } from "@/features/brand/brand-form";
import { BrandSnapshot } from "@/features/brand/brand-snapshot";
import { ReferencesPanel } from "@/features/brand/references-panel";
import { brandSteps } from "@/features/brand/fields";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Brand profile" };

const stateLabel = { not_started: "Not started", deferred: "In progress", complete: "Complete" } as const;

export default async function BrandPage() {
  let brand;
  try {
    const client = await getAuthorizedApiClient();
    brand = await client.GET("/v1/brand");
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Brand profile</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!brand.data) {
    return (
      <>
        <PageTitle className="mb-6">Brand profile</PageTitle>
        {routeFailure(toFailure(brand.response.status, brand.error))}
      </>
    );
  }

  const profile = brand.data;
  const name = profile.fields.brand_name || "Your brand";
  const stateStatus = { not_started: "draft", deferred: "pending", complete: "ready" }[profile.setup_state];
  return (
    <>
      <PageHeader
        eyebrow="Brand profile"
        title={name}
        description="The details every campaign starts from: what you sell, who you sell to and how you sound."
        actions={<StatusBadge status={stateStatus}>{stateLabel[profile.setup_state]}</StatusBadge>}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[21rem_minmax(0,1fr)]">
        <BrandSnapshot profile={profile} steps={brandSteps} />
        <div className="grid min-w-0 gap-6">
          <BrandForm
            mode="editor"
            steps={brandSteps}
            values={profile.fields}
            revision={profile.revision}
            canEdit={profile.can_edit}
            highlightMissing={[]}
          />
          {/* References are optional context: they load on their own and never hold up the profile. */}
          <Suspense fallback={<CardSkeleton lines={5} />}>
            <References />
          </Suspense>
        </div>
      </div>
    </>
  );
}

async function References() {
  let data = null;
  try {
    const client = await getAuthorizedApiClient();
    data = (await client.GET("/v1/brand/references")).data ?? null;
  } catch {
    // References are optional: the profile stays usable without them.
  }
  return data ? <ReferencesPanel data={data} /> : null;
}
